"""
Build the MovieMatch catalog (about 1000 titles) from TMDB and download every poster into images/.

What you get, by default (1000 titles):
   420 movies          famous American and British live-action movies (no Korean/Turkish/other-language movies)
    90 animation       famous animated movies, e.g. Toy Story
    90 anime           famous Japanese animation: 50 movies + 40 series
   210 TV series       famous series from around the world
    75 Korean dramas
    75 Turkish series
    40 recent releases (added on top of the groups above, 20 movies + 20 series)
"Most famous" means most rated on TMDB (sorted by number of votes). Talk shows, reality and news are left out.

Suitable for a university: by default movies are limited to US rating PG-13 or lower, and TV titles rated
TV-MA (or an 18+ rating in another country) are dropped. Change it with --max-rating (G, PG, PG-13, R, any).
These ratings are a filter, not a review: skim the catalog before you present, and block anything you do not
want by adding its id or title to data/blocklist.txt (one per line) or with `python tools/catalog_db.py remove`.

Setup (once): see tools/fetch_posters.py (free TMDB key in a .env file, pip install requests).

Usage (from the project folder)
  python tools/build_catalog.py                  build everything (about 5-10 minutes)
  python tools/build_catalog.py --movies 20 --animation 5 --anime-movies 3 --anime-series 3 --series 10 --korean 5 --turkish 5 --new 4
                                                 small trial run first
  python tools/build_catalog.py --backdrops      also download wide banner images (nicer big banner, about 60 MB more)
  python tools/build_catalog.py --prune          also delete old image files nothing uses
  python tools/build_catalog.py --skip-images    save the titles only, no posters

The titles are saved in a local SQLite database, data/catalog.db (see tools/catalog_db.py), and
data/movies.js (what the website reads) is generated from it. Embeddings you saved in the database
for titles that stay in the catalog are kept.
This REPLACES the catalog. If data/movies.js holds your own list, a copy is saved to data/movies.previous.js.
The website itself never contacts TMDB: after this runs it only reads data/movies.js and images/.
"""
import argparse
import datetime
import os
import re
import shutil
import sys
from concurrent.futures import ThreadPoolExecutor

from catalog_db import save_catalog
from catalog_db import DB, load as load_db
from studios import fill as fill_studios
from tmdb_common import DATA, IMG_DIR, ROOT, Tmdb, load_key, read_movies

NO_TV = "10763,10764,10767"           # TMDB genre ids: News, Reality, Talk
ANIMATION = 16                         # TMDB genre id
BLOCKLIST = os.path.join(ROOT, "data", "blocklist.txt")
GENRE_MAP = {                          # make TV genre names match the movie ones
    "Science Fiction": ["Sci-Fi"], "Sci-Fi & Fantasy": ["Sci-Fi", "Fantasy"],
    "Action & Adventure": ["Action", "Adventure"], "War & Politics": ["War"], "TV Movie": [],
}
TV_ORDER = ["TV-Y", "TV-Y7", "TV-G", "TV-PG", "TV-14", "TV-MA"]
TV_LIMIT = {"G": "TV-G", "PG": "TV-PG", "PG-13": "TV-14", "R": "TV-MA"}   # highest TV rating allowed per --max-rating
ADULT_NUMERIC = {"18", "18+", "19", "R18", "R18+", "NC-17", "X"}          # adult ratings used in other countries


def classify(media, lang, genre_ids):
    animated = ANIMATION in (genre_ids or [])
    if animated and lang == "ja":
        return "Anime"
    if media == "movie":
        return "Animation" if animated else "Movie"
    return {"ko": "Korean drama", "tr": "Turkish series"}.get(lang, "Series")


def parse_date(it):
    d = (it.get("release_date") or it.get("first_air_date") or "")[:10]
    try:
        return datetime.date.fromisoformat(d)
    except ValueError:
        return None


def genre_names(ids, table):
    out = []
    for gid in ids or []:
        for n in GENRE_MAP.get(table.get(gid, ""), [table.get(gid, "")]):
            if n and n not in out:
                out.append(n)
    return out


def load_blocklist():
    ids, titles = set(), set()
    if os.path.isfile(BLOCKLIST):
        for line in open(BLOCKLIST, encoding="utf-8"):
            line = line.split("#", 1)[0].strip()
            if line:
                (ids if line.startswith(("movie-", "tv-")) else titles).add(line.lower())
    return ids, titles


class Ctx:
    """Everything collect() needs, in one place."""
    def __init__(self, tmdb, table, today, max_rating, pool):
        self.tmdb, self.table, self.today, self.max_rating, self.pool = tmdb, table, today, max_rating, pool
        self.seen, self.paths, self.bpaths = set(), {}, {}
        self.block_ids, self.block_titles = load_blocklist()
        self.skipped = {"blocklist": 0, "mature TV": 0}
        self.unrated = []

    def blocked(self, mid, title):
        return mid in self.block_ids or title.lower() in self.block_titles

    def tv_check(self, tv_id):
        """'ok', 'mature' (too adult for --max-rating) or 'unrated' (TMDB has no rating for it)."""
        if self.max_rating == "any":
            return "ok"
        data = self.tmdb.json("tv/%s/content_ratings" % tv_id) or {}
        ratings = {r["iso_3166_1"]: r["rating"].strip() for r in data.get("results", []) if r.get("rating")}
        if not ratings:
            return "unrated"
        limit = TV_LIMIT.get(self.max_rating)
        if "US" in ratings:                            # the US rating decides when there is one
            r = ratings["US"]
            if r in TV_ORDER:
                return "ok" if limit is None or TV_ORDER.index(r) <= TV_ORDER.index(limit) else "mature"
        if self.max_rating != "R" and any(r in ADULT_NUMERIC for r in ratings.values()):
            return "mature"
        if self.max_rating == "R" and "TV-MA" in ratings.values():
            return "ok"
        return "ok"


def read_must_have():
    """data/must_have.txt -> [(media, title, year)]"""
    path = os.path.join(ROOT, "data", "must_have.txt")
    out = []
    if os.path.isfile(path):
        for line in open(path, encoding="utf-8"):
            line = line.split("#", 1)[0].strip()
            if not line:
                continue
            media = "movie"
            if line.lower().startswith("tv:"):
                media, line = "tv", line[3:].strip()
            m = re.fullmatch(r"(.+?)\s*\((\d{4})\)", line)
            out.append((media, m.group(1), int(m.group(2))) if m else (media, line, None))
    return out


def collect_named(ctx, wanted):
    """Look each listed title up on TMDB by name. Returns (entries, names that were not found)."""
    out, missing = [], []
    for media, name, year in wanted:
        ykey = "year" if media == "movie" else "first_air_date_year"
        hit = None
        for extra in ({ykey: year} if year else {}, {}):
            data = ctx.tmdb.json("search/" + media, query=name, include_adult="false", language="en-US", **extra) or {}
            for it in data.get("results", []):
                when = parse_date(it)
                if (it.get("poster_path") and (it.get("overview") or "").strip() and when and when <= ctx.today
                        and (not year or abs(when.year - year) <= 1)):
                    hit = it
                    break
            if hit:
                break
        if not hit:
            missing.append(name)
            continue
        mid = "%s-%s" % (media, hit["id"])
        title = (hit.get("title") or hit.get("name") or "").strip()
        if (media, hit["id"]) in ctx.seen or ctx.blocked(mid, title):
            continue
        when = parse_date(hit)
        ctx.seen.add((media, hit["id"]))
        ctx.paths[mid] = hit["poster_path"]
        ctx.bpaths[mid] = hit.get("backdrop_path")
        out.append({
            "id": mid, "tmdbId": hit["id"], "media": media, "category": classify(media, hit.get("original_language"), hit.get("genre_ids")),
            "title": title, "year": when.year, "genres": genre_names(hit.get("genre_ids"), ctx.table),
            "rating": round(float(hit.get("vote_average") or 0), 1), "overview": hit["overview"].strip(), "poster": "",
            "isNew": (ctx.today - when).days <= 365,
        })
    return out, missing


def collect(ctx, media, params, want, category):
    """Walk TMDB's discover pages (best first) until `want` usable titles are found."""
    out, page, total = [], 1, 1
    while len(out) < want and page <= min(total, 500):
        data = ctx.tmdb.json("discover/" + media, include_adult="false", language="en-US", page=page, **params)
        if not data:
            break
        total = data.get("total_pages", 1)
        cands = []
        for it in data.get("results", []):
            title = (it.get("title") or it.get("name") or "").strip()
            when = parse_date(it)
            cat = classify(media, it.get("original_language"), it.get("genre_ids"))
            if ((media, it["id"]) in ctx.seen or not title or not when or when > ctx.today or not it.get("poster_path")
                    or not (it.get("overview") or "").strip() or (category and cat != category)):
                continue
            if ctx.blocked("%s-%s" % (media, it["id"]), title):
                ctx.skipped["blocklist"] += 1
                continue
            cands.append((it, title, when, cat))
        if media == "tv" and cands:                    # TV ratings need one extra request per title
            verdicts = list(ctx.pool.map(lambda c: ctx.tv_check(c[0]["id"]), cands))
            kept = []
            for c, v in zip(cands, verdicts):
                if v == "mature":
                    ctx.skipped["mature TV"] += 1
                else:
                    if v == "unrated":
                        ctx.unrated.append(c[1])
                    kept.append(c)
            cands = kept
        for it, title, when, cat in cands:
            if len(out) >= want:
                break
            ctx.seen.add((media, it["id"]))
            mid = "%s-%s" % (media, it["id"])
            ctx.paths[mid] = it["poster_path"]
            ctx.bpaths[mid] = it.get("backdrop_path")
            out.append({
                "id": mid, "tmdbId": it["id"], "media": media, "category": cat, "title": title, "year": when.year,
                "genres": genre_names(it.get("genre_ids"), ctx.table), "rating": round(float(it.get("vote_average") or 0), 1),
                "overview": it["overview"].strip(), "poster": "",
                "isNew": (ctx.today - when).days <= 365,
            })
        page += 1
    return out


def main():
    ap = argparse.ArgumentParser(description="Build the MovieMatch catalog from TMDB")
    ap.add_argument("--movies", type=int, default=450, help="American/British live-action movies")
    ap.add_argument("--animation", type=int, default=90, help="animated movies (not Japanese)")
    ap.add_argument("--anime-movies", type=int, default=0)
    ap.add_argument("--anime-series", type=int, default=0)
    ap.add_argument("--series", type=int, default=300)
    ap.add_argument("--korean", type=int, default=0, help="Korean dramas")
    ap.add_argument("--turkish", type=int, default=0, help="Turkish series")
    ap.add_argument("--skip-studios", action="store_true", help="do not fetch studio / network names (used for searching by company)")
    ap.add_argument("--no-must-have", action="store_true", help="ignore data/must_have.txt")
    ap.add_argument("--new", type=int, default=40, help="recent releases (half movies, half series)")
    ap.add_argument("--max-rating", default="PG-13", choices=["G", "PG", "PG-13", "R", "any"],
                    help="most mature US rating allowed (movies) / TV equivalent (default PG-13)")
    ap.add_argument("--size", default="w342", choices=["w342", "w500", "w780"], help="poster width (w342 keeps the site light)")
    ap.add_argument("--backdrops", action="store_true",
                    help="also download a wide banner image per title for the big top banner (about 60 MB extra)")
    ap.add_argument("--backdrop-size", default="w780", choices=["w300", "w780", "w1280"])
    ap.add_argument("--skip-images", action="store_true")
    ap.add_argument("--force", action="store_true", help="download posters again even if the file exists")
    ap.add_argument("--prune", action="store_true", help="delete poster files that no title uses")
    args = ap.parse_args()

    key = load_key()
    if not key:
        sys.exit("No TMDB key found. Put TMDB_KEY=... in a .env file or set the TMDB_KEY variable (see tools/fetch_posters.py).")
    tmdb = Tmdb(key)
    today = datetime.date.today()
    recent = (today - datetime.timedelta(days=365)).isoformat()

    table = {}
    for media in ("movie", "tv"):
        data = tmdb.json("genre/%s/list" % media, language="en-US") or {}
        table.update({g["id"]: g["name"] for g in data.get("genres", [])})

    cert = {} if args.max_rating == "any" else {"certification_country": "US", "certification.lte": args.max_rating}
    en_movie = {"sort_by": "vote_count.desc", "with_original_language": "en", "with_origin_country": "US|GB", **cert}
    ja_movie = {"sort_by": "vote_count.desc", "with_original_language": "ja", "with_genres": str(ANIMATION), **cert}
    tv = {"sort_by": "vote_count.desc", "without_genres": NO_TV}

    with ThreadPoolExecutor(max_workers=8) as pool:
        ctx = Ctx(tmdb, table, today, args.max_rating, pool)
        groups = []
        plan = [  # (label, media, discover filters, how many, category the title must belong to)
            ("recent movies", "movie", {"sort_by": "popularity.desc", "primary_release_date.gte": recent, "vote_count.gte": 50,
                                        "with_original_language": "en", **cert}, args.new // 2, None),
            ("recent series", "tv", {"sort_by": "popularity.desc", "first_air_date.gte": recent, "vote_count.gte": 20,
                                     "without_genres": NO_TV}, args.new - args.new // 2, None),
            ("Korean dramas", "tv", {**tv, "with_original_language": "ko"}, args.korean, "Korean drama"),
            ("Turkish series", "tv", {**tv, "with_original_language": "tr"}, args.turkish, "Turkish series"),
            ("anime series", "tv", {**tv, "with_original_language": "ja", "with_genres": str(ANIMATION)}, args.anime_series, "Anime"),
            ("anime movies", "movie", ja_movie, args.anime_movies, "Anime"),
            ("animation", "movie", {**en_movie, "with_genres": str(ANIMATION)}, args.animation, "Animation"),
            ("series", "tv", tv, args.series, "Series"),
            ("movies", "movie", {**en_movie, "without_genres": str(ANIMATION)}, args.movies, "Movie"),
        ]
        if not args.no_must_have:                    # the world's most famous titles, looked up by name, go in first
            named, missing = collect_named(ctx, read_must_have())
            print("%-15s %d found" % ("must-have list", len(named)))
            if missing:
                print("  not found on TMDB: " + ", ".join(missing[:40]) + (" ..." if len(missing) > 40 else ""))
            groups.append((max(len(named), 1), named))
        for label, media, params, want, category in plan:
            if want <= 0:
                continue
            items = collect(ctx, media, params, want, category)
            note = "" if len(items) >= want else "   (TMDB had no more that fit the rules)"
            print("%-15s %d of %d%s" % (label, len(items), want, note))
            groups.append((want, items))

    # Mix the groups so the first screen shows every type together.
    ranked = sorted(((i + 0.5) / want, n, m) for n, (want, items) in enumerate(groups) for i, m in enumerate(items))
    catalog = [m for _, _, m in ranked]
    if not catalog:
        sys.exit("TMDB returned nothing. Check your key and internet connection.")

    for m in catalog:                                # image files from an earlier run stay linked
        if os.path.isfile(os.path.join(IMG_DIR, m["id"] + ".jpg")):
            m["poster"] = "images/%s.jpg" % m["id"]
        if os.path.isfile(os.path.join(IMG_DIR, "backdrops", m["id"] + ".jpg")):
            m["backdrop"] = "images/backdrops/%s.jpg" % m["id"]

    if os.path.isfile(DATA):                         # keep a copy of a hand-made list
        if "Generated" not in read_movies()[0]:
            shutil.copy(DATA, os.path.join(ROOT, "data", "movies.previous.js"))
            print("Saved your old list as data/movies.previous.js")
    if os.path.isfile(DB):                           # studio names fetched on an earlier run are kept
        old = {m["id"]: m["studios"] for m in load_db() if "studios" in m}
        for m in catalog:
            if m["id"] in old:
                m["studios"] = old[m["id"]]
    save_catalog(catalog)
    print("Saved %d titles to data/catalog.db and data/movies.js" % len(catalog))
    if not args.skip_studios:
        n = fill_studios(tmdb, catalog)
        save_catalog(catalog)
        print("Studio / network names: %d titles looked up (search by Disney, Marvel, HBO, Netflix ... works)." % n)

    if not args.skip_images:
        os.makedirs(IMG_DIR, exist_ok=True)

        def fetch(m):
            dest = os.path.join(IMG_DIR, m["id"] + ".jpg")
            if os.path.isfile(dest) and not args.force:
                return m, "have", ""
            try:
                tmdb.download(ctx.paths[m["id"]], args.size, dest)
                return m, "ok", ""
            except RuntimeError as e:
                return m, "fail", tmdb.scrub(e)

        done = {"ok": 0, "have": 0, "fail": 0}
        try:
            with ThreadPoolExecutor(max_workers=8) as pool:
                for n, (m, status, why) in enumerate(pool.map(fetch, catalog), 1):
                    done[status] += 1
                    m["poster"] = "images/%s.jpg" % m["id"] if status != "fail" else ""
                    if status == "fail":
                        print("  no poster for %s (%s)" % (m["title"], why))
                    if n % 100 == 0:
                        print("  posters: %d / %d" % (n, len(catalog)))
        finally:
            save_catalog(catalog)                    # saves progress even if interrupted
        print("Posters: %d downloaded, %d already there, %d failed (these show the fallback image)." % (done["ok"], done["have"], done["fail"]))

    if args.backdrops and not args.skip_images:
        bdir = os.path.join(IMG_DIR, "backdrops")
        os.makedirs(bdir, exist_ok=True)

        def fetch_back(m):
            path = ctx.bpaths.get(m["id"])
            dest = os.path.join(bdir, m["id"] + ".jpg")
            if not path:
                return m, "none"
            if os.path.isfile(dest) and not args.force:
                return m, "ok"
            try:
                tmdb.download(path, args.backdrop_size, dest)
                return m, "ok"
            except RuntimeError:
                return m, "none"

        got = 0
        try:
            with ThreadPoolExecutor(max_workers=8) as pool:
                for n, (m, status) in enumerate(pool.map(fetch_back, catalog), 1):
                    if status == "ok":
                        m["backdrop"] = "images/backdrops/%s.jpg" % m["id"]
                        got += 1
                    if n % 200 == 0:
                        print("  banner images: %d / %d" % (n, len(catalog)))
        finally:
            save_catalog(catalog)
        print("Banner images: %d saved (titles without one use their poster in the big banner)." % got)

    if args.prune:
        used = {os.path.basename(m["poster"]) for m in catalog if m["poster"]}
        gone = [os.path.join(IMG_DIR, f) for f in os.listdir(IMG_DIR) if f.lower().endswith(".jpg") and f not in used]
        bdir = os.path.join(IMG_DIR, "backdrops")
        if os.path.isdir(bdir):
            used_b = {os.path.basename(m["backdrop"]) for m in catalog if m.get("backdrop")}
            gone += [os.path.join(bdir, f) for f in os.listdir(bdir) if f.lower().endswith(".jpg") and f not in used_b]
        for f in gone:
            os.remove(f)
        print("Deleted %d unused image files." % len(gone))

    counts = {}
    for m in catalog:
        counts[m["category"]] = counts.get(m["category"], 0) + 1
    print("\nCatalog: " + ", ".join("%d %s" % (v, k) for k, v in sorted(counts.items())) +
          "; %d marked new." % sum(1 for m in catalog if m["isNew"]))
    print("Rating limit: %s. Dropped %d adult-rated TV titles and %d from your blocklist." %
          (args.max_rating, ctx.skipped["mature TV"], ctx.skipped["blocklist"]))
    if ctx.unrated:
        print("%d TV titles have no rating on TMDB, so they could not be checked (review them):" % len(ctx.unrated))
        print("  " + ", ".join(ctx.unrated[:25]) + (" ..." if len(ctx.unrated) > 25 else ""))
    print("Verify with:  python tools/fetch_posters.py --check")


if __name__ == "__main__":
    main()
