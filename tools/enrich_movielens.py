"""
Give every MovieLens title its TMDB data: overview, rating, studios, poster, banner (backdrop) and YouTube trailer.

  python tools/enrich_movielens.py                 look up and fill every title that is not done yet (safe to re-run)
  python tools/enrich_movielens.py --limit 20      small trial run on the first 20 titles
  python tools/enrich_movielens.py --force         look everything up again
  python tools/enrich_movielens.py --backdrop-size w300   smaller banners (default w780)
  python tools/enrich_movielens.py --no-backdrops  posters and trailers only

Needs a free TMDB key in .env (TMDB_KEY=...), same as the other tools, and `pip install requests`.
Run it after tools/import_movielens.py. About 10-15 minutes for 1,681 titles; roughly 35 MB of posters
and 100-200 MB of banners (use --backdrop-size w300 to cut that to about a third).

How a title is matched (the part that has to be right)
  1. TMDB search by title + release year. Then by title alone, then by the alternative titles MovieLens lists
     (for example "Seven (Se7en)"), if data/ml-100k/u.item is present.
  2. A candidate is accepted only if its title (or original title) equals the MovieLens title after ignoring case,
     accents, punctuation and a leading article, AND its release year is within 1 year of the MovieLens year.
     The closest year wins, then the most voted. So "Father of the Bride (1991)" never gets the 1950 film.
  3. If nothing matches exactly, a near-identical title (95% similar) with the SAME year is accepted.
  4. Otherwise the title stays unmatched. It is listed, never guessed.
Everything that was not an exact title and year match is written to data/enrich_report.txt for a quick eyeball.

To fix a title yourself, add a line to data/tmdb_overrides.txt:   ml-123 = 456     (MovieLens id = TMDB movie id)
then run this script again. Use TMDB id 0 to leave a title without TMDB data on purpose.

Genres stay the MovieLens ones. Posters go to images/<id>.jpg and banners to images/backdrops/<id>.jpg.
"""
import argparse
import difflib
import os
import re
import sys
import unicodedata
from concurrent.futures import ThreadPoolExecutor

from catalog_db import load_catalog, save_catalog
from studios import studio_names
from tmdb_common import IMG_DIR, ROOT, Tmdb, load_key
from trailers import pick

ITEM = os.path.join(ROOT, "data", "ml-100k", "u.item")
OVERRIDES = os.path.join(ROOT, "data", "tmdb_overrides.txt")
REPORT = os.path.join(ROOT, "data", "enrich_report.txt")
ARTICLES = r"(?:the|a|an|il|la|le|les|das|der|die|el|los|las|lo|de|den|det|een|un|une|het|l)"
FUZZY = 0.95


# ---------- matching (pure functions, no network) ----------
def norm(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower().replace("&", " and ")
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", s)).strip()


def keys(s):
    """The comparable forms of a title: normalised, and without a leading article."""
    n = norm(s)
    out = {n} if n else set()
    stripped = re.sub(r"^%s\s+" % ARTICLES, "", n)
    if stripped and stripped != n:
        out.add(stripped)
    return out


def alt_titles(raw):
    """MovieLens 'Postino, Il (Postman, The) (1994)' -> ['The Postman'] (the alternative names in brackets)."""
    t = re.sub(r"\((\d{4})\)(?:\s*\(V\))?\s*$", "", raw.strip()).strip()
    parts = re.findall(r"\(([^()]+)\)", t)
    out = []
    for p in parts:
        a = re.fullmatch(r"(.+), (%s)" % ARTICLES, p, flags=re.I)
        out.append("%s %s" % (a.group(2), a.group(1)) if a else p)
    return out


def year_of(r):
    d = (r.get("release_date") or "")[:4]
    return int(d) if d.isdigit() else None


def choose(results, title, year, alts=()):
    """Pick the TMDB search result that is this MovieLens title. Returns (result, how) or (None, "").
    how is "exact" (title and year equal), "year+1" (title equal, year off by one) or "fuzzy" (near-identical title, same year)."""
    wanted = keys(title).union(*[keys(a) for a in alts])
    exact, fuzzy = [], []
    for r in results:
        if not r.get("id"):
            continue
        ry = year_of(r)
        dy = abs(ry - year) if (ry and year) else 99
        names = keys(r.get("title")) | keys(r.get("original_title"))
        order = (dy, -(r.get("vote_count") or 0), -(r.get("popularity") or 0))
        if wanted & names and dy <= 1:
            exact.append((order, r))
        elif dy == 0 and names:
            ratio = max(difflib.SequenceMatcher(None, a, b).ratio() for a in wanted for b in names)
            if ratio >= FUZZY:
                fuzzy.append(((-ratio,) + order, r))
    if exact:
        exact.sort(key=lambda x: x[0])
        best = exact[0]
        return best[1], ("exact" if best[0][0] == 0 else "year+1")
    if fuzzy:
        fuzzy.sort(key=lambda x: x[0])
        return fuzzy[0][1], "fuzzy"
    return None, ""


def find(tmdb, title, year, alts):
    """Search TMDB for a MovieLens title. Returns (result, how)."""
    tries = [(title, year), (title, None)] + [(a, y) for a in alts for y in (year, None)]
    for q, y in tries:
        params = {"query": q, "include_adult": "false", "language": "en-US"}
        if y:
            params["year"] = y
        data = tmdb.json("search/movie", **params) or {}
        hit, how = choose(data.get("results", []), title, year, alts)
        if hit:
            return hit, how
    return None, ""


# ---------- files ----------
def read_overrides():
    out = {}
    if os.path.isfile(OVERRIDES):
        for line in open(OVERRIDES, encoding="utf-8"):
            line = line.split("#", 1)[0].strip()
            m = re.fullmatch(r"(ml-\d+)\s*=\s*(\d+)", line)
            if m:
                out[m.group(1)] = int(m.group(2))
    return out


def read_alts():
    """MovieLens id -> alternative titles, from the raw u.item if you have it (optional)."""
    out = {}
    if os.path.isfile(ITEM):
        for line in open(ITEM, encoding="latin-1"):
            f = line.split("|")
            if len(f) > 2:
                out["ml-" + f[0]] = alt_titles(f[1])
    return out


# ---------- one title ----------
def work(tmdb, m, args, overrides, alts):
    """Look one title up and download its images. Returns (m, updates, how, problems) without touching m."""
    mid, problems, how = m["id"], [], "have"
    poster_dest = os.path.join(IMG_DIR, mid + ".jpg")
    back_dest = os.path.join(IMG_DIR, "backdrops", mid + ".jpg")
    if mid in overrides:                             # your own fix always wins
        tid, how = overrides[mid], "override"
    else:
        tid = None if args.force else m.get("tmdbId")   # --force matches again from scratch
    if tid == 0:
        return m, {}, "skipped", []
    done = (tid and not args.force and tid == m.get("tmdbId") and m.get("overview") and "trailer" in m and "studios" in m
            and os.path.isfile(poster_dest) and (args.no_backdrops or os.path.isfile(back_dest) or m.get("backdrop") == ""))
    if done:
        return m, {}, ("override" if how == "override" else "have"), []
    if not tid:
        hit, how = find(tmdb, m["title"], m.get("year"), alts.get(mid, []))
        if not hit:
            return m, {}, "none", ["no TMDB match"]
        tid = hit["id"]
    data = tmdb.json("movie/%s" % tid, language="en-US", append_to_response="videos") or {}
    if not data:
        return m, {}, "none", ["TMDB has no movie with id %s" % tid]
    up = {"tmdbId": tid, "overview": (data.get("overview") or "").strip(), "studios": studio_names("movie", data)}
    if data.get("vote_average"):
        up["rating"] = round(float(data["vote_average"]), 1)
    key = pick((data.get("videos") or {}).get("results"))
    if not key:                                      # some titles only have trailers in other languages
        key = pick((tmdb.json("movie/%s/videos" % tid) or {}).get("results"))
    up["trailer"] = key
    if data.get("poster_path"):
        try:
            if args.force or not os.path.isfile(poster_dest):
                tmdb.download(data["poster_path"], args.size, poster_dest)
            up["poster"] = "images/%s.jpg" % mid
        except RuntimeError as e:
            problems.append("poster download failed (%s)" % tmdb.scrub(e))
    else:
        problems.append("TMDB has no poster")
    if not args.no_backdrops:
        if data.get("backdrop_path"):
            try:
                if args.force or not os.path.isfile(back_dest):
                    tmdb.download(data["backdrop_path"], args.backdrop_size, back_dest)
                up["backdrop"] = "images/backdrops/%s.jpg" % mid
            except RuntimeError as e:
                problems.append("banner download failed (%s)" % tmdb.scrub(e))
        else:
            up["backdrop"] = ""
    return m, up, how, problems


def safe_work(tmdb, m, args, overrides, alts):
    try:
        return work(tmdb, m, args, overrides, alts)
    except RuntimeError as e:                        # network trouble after retries: leave the title as it was, retry next run
        return m, {}, "error", ["lookup failed (%s)" % tmdb.scrub(e)]


def main():
    ap = argparse.ArgumentParser(description="Fill MovieLens titles with TMDB overview, poster, banner and trailer")
    ap.add_argument("--limit", type=int, default=0, help="only the first N titles (trial run)")
    ap.add_argument("--force", action="store_true", help="look every title up again and download images again")
    ap.add_argument("--size", default="w342", choices=["w342", "w500", "w780"], help="poster width")
    ap.add_argument("--backdrop-size", default="w780", choices=["w300", "w780", "w1280"])
    ap.add_argument("--no-backdrops", action="store_true", help="skip the wide banner images")
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()

    key = load_key()
    if not key:
        sys.exit("No TMDB key found. Put TMDB_KEY=... in a .env file or set the TMDB_KEY variable (see tools/fetch_posters.py).")
    movies = load_catalog()
    if not movies or not all(str(m["id"]).startswith("ml-") for m in movies):
        sys.exit("This catalog is not the MovieLens one. Run  python tools/import_movielens.py  first.")
    tmdb = Tmdb(key)
    os.makedirs(os.path.join(IMG_DIR, "backdrops"), exist_ok=True)
    overrides, alts = read_overrides(), read_alts()
    todo = movies[:args.limit] if args.limit else movies

    counts = {"exact": 0, "year+1": 0, "fuzzy": 0, "override": 0, "have": 0, "skipped": 0, "none": 0, "error": 0}
    review, unmatched, issues = [], [], []
    try:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            for n, (m, up, how, problems) in enumerate(pool.map(lambda m: safe_work(tmdb, m, args, overrides, alts), todo), 1):
                counts[how] = counts.get(how, 0) + 1
                m.update(up)
                label = "%s %s (%s)" % (m["id"], m["title"], m.get("year"))
                if how in ("none", "error"):
                    unmatched.append("%s   %s" % (label, "; ".join(problems)))
                elif how in ("year+1", "fuzzy", "override"):
                    review.append("%-8s %s  ->  TMDB %s" % (how, label, m.get("tmdbId")))
                if problems and how not in ("none", "error"):
                    issues.append("%s   %s" % (label, "; ".join(problems)))
                if n % 100 == 0:
                    save_catalog(movies)             # progress is kept if you stop it
                    print("  %d / %d" % (n, len(todo)))
    finally:
        save_catalog(movies)

    with open(REPORT, "w", encoding="utf-8") as f:
        f.write("# Written by tools/enrich_movielens.py. It covers THIS run only (titles already done in an earlier run are not listed again;\n")
        f.write("# use --force for a full report). Fix a title by adding 'ml-<id> = <TMDB movie id>' to data/tmdb_overrides.txt and re-running.\n")
        f.write("\n## Not matched on TMDB, or lookup failed (%d)\n" % len(unmatched) + "\n".join(unmatched) + "\n")
        f.write("\n## Matched, but not an exact title+year match: please eyeball (%d)\n" % len(review) + "\n".join(review) + "\n")
        f.write("\n## Matched, but something is missing (%d)\n" % len(issues) + "\n".join(issues) + "\n")
    print("\nMatched exactly: %d   year off by one: %d   near-identical title: %d   by override: %d   already done: %d   NOT matched: %d   network errors: %d" % (
        counts["exact"], counts["year+1"], counts["fuzzy"], counts["override"], counts["have"], counts["none"], counts["error"]))
    print("With poster: %d   with banner: %d   with trailer: %d   (of %d titles)" % (
        sum(1 for m in todo if m.get("poster")), sum(1 for m in todo if m.get("backdrop")),
        sum(1 for m in todo if m.get("trailer")), len(todo)))
    print("Report: data/enrich_report.txt  (unmatched titles and matches worth a look)")
    print("Verify with:  python tools/fetch_posters.py --check")


if __name__ == "__main__":
    main()
