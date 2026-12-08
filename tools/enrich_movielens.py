"""
Give every MovieLens title its TMDB data: overview, rating, studios, poster, banner (backdrop) and YouTube trailer.

  python tools/enrich_movielens.py                 look up and fill every title that is not done yet (safe to re-run)
  python tools/enrich_movielens.py --limit 20      small trial run on the first 20 titles
  python tools/enrich_movielens.py --force         look everything up again
  python tools/enrich_movielens.py --backdrop-size w300   smaller banners (default w780)
  python tools/enrich_movielens.py --no-backdrops  posters and trailers only
  python tools/enrich_movielens.py --explain "Richie Rich" 1994   show what TMDB returns for one title and why it did/didn't match
  python tools/enrich_movielens.py --explain-unmatched   the same for every title still unmatched, into data/enrich_explain.txt

Needs a free TMDB key in .env (TMDB_KEY=...), same as the other tools, and `pip install requests`.
Run it after tools/import_movielens.py. About 10-15 minutes for 1,681 titles; roughly 35 MB of posters
and 100-200 MB of banners (use --backdrop-size w300 to cut that to about a third).

How a title is matched (the part that has to be right)
  1. TMDB search by title + release year. Then by title alone, then by variants (the part before/after a colon, a title
     without its "Stephen King's" style prefix), then by the alternative titles MovieLens lists (for example
     "Seven (Se7en)"; read from data/ml_alt_titles.tsv, or from data/ml-100k/u.item if you have it, plus any
     English names you add yourself in data/ml_alt_titles_extra.tsv).
  2. A candidate is accepted only if its title (or original title) equals the MovieLens title after ignoring case,
     accents, punctuation, a leading article, spaces ("Mouse Hunt" = "MouseHunt"), "&"/"+" = "and", "Blvd" = "Boulevard",
     "II" = "2" and "8 1/2" = "8½", AND its release year is within 1 year of the MovieLens year.
     The closest year wins, then the most voted. So "Father of the Bride (1991)" never gets the 1950 film.
  3. If nothing matches exactly, a near-identical title (95% similar) with the SAME year is accepted.
  4. If still nothing, a looser rule (year within 1, closest wins): the MovieLens title equals one side of a TMDB "Title: Subtitle"
     ("The Professional" = "Léon: The Professional"), or a long subtitle matches ("Star Trek: The Wrath of Khan" =
     "Star Trek II: The Wrath of Khan"; any 2+ word subtitle that is not just "the movie" or "part 2"), or the title matches without its "<Name>'s" prefix, or one half of the MovieLens
     title is the whole TMDB title ("Tales From the Crypt Presents: Demon Knight" = "Demon Knight").
  5. Otherwise the title stays unmatched. It is listed, never guessed.
Everything from steps 2 (year off by one), 3 and 4 is written to data/enrich_report.txt for a quick eyeball.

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
ALT_FILE = os.path.join(ROOT, "data", "ml_alt_titles.tsv")
ALT_EXTRA = os.path.join(ROOT, "data", "ml_alt_titles_extra.tsv")     # your own additions: ml-123<TAB>English title<TAB>another
OVERRIDES = os.path.join(ROOT, "data", "tmdb_overrides.txt")
REPORT = os.path.join(ROOT, "data", "enrich_report.txt")
ARTICLES = r"(?:the|a|an|il|la|le|les|das|der|die|el|los|las|lo|de|den|det|een|un|une|het|l)"
FUZZY = 0.95
GENERIC = {"the", "a", "an", "movie", "film", "part", "episode", "chapter", "volume", "vol", "story", "returns", "return", "one", "two", "three", "four", "five", "ii", "iii", "iv"}


# ---------- matching (pure functions, no network) ----------
WORDS = {"ii": "2", "iii": "3", "iv": "4", "blvd": "boulevard", "vs": "versus"}


def norm(s):
    """Lower-case ASCII words: no accents, punctuation or apostrophes ("Boy's" = "Boys"), '&'/'+' as 'and', letters and digits apart ('Alien3' = 'Alien 3'),
    'II' as '2', '8 1/2' and '8½' alike."""
    s = (s or "").replace("\u00bd", " 1 2 ").replace("\u00a2", "c")      # "Ri¢hie Ri¢h" (TMDB's title for Richie Rich)
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower().replace("&", " and ").replace("+", " and ")
    s = s.replace("'", "").replace("\u2019", "")
    s = re.sub(r"[^a-z0-9]+", " ", s)
    s = re.sub(r"(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])", " ", s)
    return " ".join(WORDS.get(w, w) for w in s.split())


def keys(s):
    """The comparable forms of a title: normalised, without a leading article, and without spaces ('mouse hunt' = 'mousehunt')."""
    n = norm(s)
    out = {n} if n else set()
    stripped = re.sub(r"^%s\s+" % ARTICLES, "", n)
    if stripped and stripped != n:
        out.add(stripped)
    return out | {k.replace(" ", "") for k in out}


def parts(s):
    """'Star Trek II: The Wrath of Khan' -> ['Star Trek II', 'The Wrath of Khan']"""
    return [p for p in re.split(r":| - ", s or "") if p.strip()]


def without_possessive(s):
    """'Stephen King's The Langoliers' -> 'The Langoliers' (only when the owner has 2+ words, so 'Schindler's List' is left alone)."""
    m = re.match(r"^(?:[\w.]+\s+)+[\w.]+(?:'|\u2019)s\s+(.+)$", (s or "").strip())
    return m.group(1) if m else None


def strong(k):
    """A subtitle that identifies a film on its own: 2+ words, not just generic ones like 'the movie' or 'part 2'."""
    w = k.split()
    return len(w) >= 2 and not all(x in GENERIC or x.isdigit() for x in w)


def loose_match(titles, r):
    """Looser rules (the year must still be within 1): the MovieLens title is one side of a TMDB 'Title: Subtitle', or a long subtitle of it matches,
    or it matches without its '<Owner>'s' prefix."""
    cand = set()
    for t in (r.get("title"), r.get("original_title")):
        for p in parts(t):
            cand |= keys(p)
    full = keys(r.get("title")) | keys(r.get("original_title"))
    for w in titles:
        if keys(w) & cand:                                            # "The Professional" = "Leon: The Professional"
            return True
        wp = without_possessive(w)
        if wp and keys(wp) & (cand | full):                           # "Stephen King's The Langoliers" = "The Langoliers"
            return True
        for i, p in enumerate(parts(w)):                              # "Tales From the Crypt Presents: Demon Knight" = "Demon Knight"
            core = re.sub(r"^%s\s+" % ARTICLES, "", norm(p))
            words = core.split()
            if words and all(w in GENERIC or w.isdigit() for w in words):
                continue                                              # "The Movie", "Part 2", "Returns" alone are too weak to identify a film
            if (len(words) >= 2 or (i == 0 and len(core) >= 6)) and keys(p) & full:
                return True
        for p in parts(w):
            if any(strong(k) and k in cand for k in keys(p)):             # "...: Demon Knight" = "Tales from the Crypt: Demon Knight"
                return True
    return False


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
    how is "exact" (title and year equal), "year+1" (title equal, year off by one), "fuzzy" (near-identical title, same year)
    or "subtitle" (looser title rule, year within 1)."""
    wanted = keys(title).union(*[keys(a) for a in alts])
    exact, fuzzy, loose = [], [], []
    for r in results:
        if not r.get("id"):
            continue
        ry = year_of(r)
        dy = abs(ry - year) if (ry and year) else 99
        names = keys(r.get("title")) | keys(r.get("original_title"))
        order = (dy, -(r.get("vote_count") or 0), -(r.get("popularity") or 0))
        if wanted & names and dy <= 1:
            exact.append((order, r))
            continue
        if dy == 0 and names:
            ratio = max(difflib.SequenceMatcher(None, a, b).ratio() for a in wanted for b in names)
            if ratio >= FUZZY:
                fuzzy.append(((-ratio,) + order, r))
                continue
        if dy <= 1 and loose_match([title, *alts], r):
            loose.append((order, r))
    if exact:
        exact.sort(key=lambda x: x[0])
        best = exact[0]
        return best[1], ("exact" if best[0][0] == 0 else "year+1")
    if fuzzy:
        fuzzy.sort(key=lambda x: x[0])
        return fuzzy[0][1], "fuzzy"
    if loose:
        loose.sort(key=lambda x: x[0])
        return loose[0][1], "subtitle"
    return None, ""


def search_plan(title, year, alts):
    """The TMDB searches tried for a title, in order: [(query, year or None), ...]."""
    ps = parts(title)
    extra = [p.strip() for p in ps] if len(ps) > 1 else []
    wp = without_possessive(title)
    if wp:
        extra.append(wp)
    spelled = []                                          # TMDB often drops the apostrophe: "Boy's Life 2" is "Boys Life 2"
    for t in [title, *alts]:
        v = re.sub(r"['\u2019]", "", t)
        if v != t:
            spelled.append(v)
    tries = ([(title, year), (title, None)] + [(v, year) for v in extra] + [(a, y) for a in alts for y in (year, None)]
             + [(v, y) for v in spelled for y in (year, None)])
    out = []
    for t in tries:
        if t not in out:
            out.append(t)
    return out


def search(tmdb, q, y):
    params = {"query": q, "include_adult": "false", "language": "en-US"}
    if y:
        params["year"] = y
    return (tmdb.json("search/movie", **params) or {}).get("results", [])


def find(tmdb, title, year, alts):
    """Search TMDB for a MovieLens title. Returns (result, how)."""
    for q, y in search_plan(title, year, alts):
        hit, how = choose(search(tmdb, q, y), title, year, alts)
        if hit:
            return hit, how
    return None, ""


def explain(title, year, tmdb=None, alts=None, limit=6, max_searches=99, out=print):
    """Show what TMDB returns for a title and why it was or was not accepted:  --explain "Richie Rich" 1994"""
    tmdb = tmdb or Tmdb(load_key())
    if alts is None:
        alts = []
        for m in load_catalog():
            if m["title"].lower() == title.lower() and m.get("year") == year:
                alts = read_alts().get(m["id"], [])
                out("%s  alternative titles: %s" % (m["id"], alts or "none"))
    for q, y in search_plan(title, year, alts)[:max_searches]:
        res = search(tmdb, q, y)
        hit, how = choose(res, title, year, alts)
        out("\nsearch %r year=%s -> %d results   ==> %s" % (q, y or "-", len(res), ("MATCH %s (%s) TMDB %s" % (hit.get("title"), how, hit["id"])) if hit else "no match"))
        for r in res[:limit]:
            out("    %-8s %-45.45s %-30.30s %s" % (r.get("id"), r.get("title"), r.get("original_title"), (r.get("release_date") or "")[:4]))


def explain_unmatched(workers=4):
    """Explain every title that still has no TMDB match, into data/enrich_explain.txt (send me that file)."""
    tmdb, alts, overrides = Tmdb(load_key()), read_alts(), read_overrides()
    todo = [m for m in load_catalog() if not m.get("tmdbId") and overrides.get(m["id"]) != 0]
    def one(m):
        lines = ["", "=" * 78, "%s  %s (%s)  alternative titles: %s" % (m["id"], m["title"], m.get("year"), alts.get(m["id"]) or "none")]
        try:
            explain(m["title"], m.get("year"), tmdb, alts.get(m["id"], []), limit=4, max_searches=4, out=lines.append)
        except RuntimeError as e:
            lines.append("lookup failed: %s" % tmdb.scrub(e))
        return "\n".join(lines)
    with ThreadPoolExecutor(max_workers=workers) as pool:
        text = "\n".join(pool.map(one, todo))
    with open(os.path.join(ROOT, "data", "enrich_explain.txt"), "w", encoding="utf-8") as f:
        f.write("# What TMDB returns for each title that is still unmatched (%d titles)\n%s\n" % (len(todo), text))
    print("Explained %d unmatched titles in data/enrich_explain.txt" % len(todo))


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
    """MovieLens id -> alternative titles. From the raw u.item if you have it, else from data/ml_alt_titles.tsv (shipped)."""
    out = {}
    if os.path.isfile(ITEM):
        for line in open(ITEM, encoding="latin-1"):
            f = line.split("|")
            if len(f) > 2:
                out["ml-" + f[0]] = alt_titles(f[1])
    elif os.path.isfile(ALT_FILE):
        for line in open(ALT_FILE, encoding="utf-8"):
            f = line.rstrip("\n").split("\t")
            if len(f) > 1 and f[0].startswith("ml-"):
                out[f[0]] = [a for a in f[1:] if a]
    if os.path.isfile(ALT_EXTRA):
        for line in open(ALT_EXTRA, encoding="utf-8"):
            f = line.split("#", 1)[0].rstrip("\n").split("\t")
            if len(f) > 1 and f[0].strip().startswith("ml-"):
                out.setdefault(f[0].strip(), [])
                out[f[0].strip()] += [a.strip() for a in f[1:] if a.strip() and a.strip() not in out[f[0].strip()]]
    return {k: v for k, v in out.items() if v}


def write_alt_file():
    """Regenerate data/ml_alt_titles.tsv from the raw u.item:  python tools/enrich_movielens.py --write-alt-titles"""
    alts = {}
    for line in open(ITEM, encoding="latin-1"):
        f = line.split("|")
        if len(f) > 2 and alt_titles(f[1]):
            alts["ml-" + f[0]] = alt_titles(f[1])
    with open(ALT_FILE, "w", encoding="utf-8", newline="\n") as f:
        for k in sorted(alts, key=lambda x: int(x[3:])):
            f.write(k + "\t" + "\t".join(alts[k]) + "\n")
    print("Wrote %d titles with alternative names to data/ml_alt_titles.tsv" % len(alts))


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
    ap.add_argument("--explain", nargs=2, metavar=("TITLE", "YEAR"), help='show what TMDB returns for one title, e.g. --explain "Richie Rich" 1994')
    ap.add_argument("--explain-unmatched", action="store_true", help="explain every title that is still unmatched into data/enrich_explain.txt")
    ap.add_argument("--write-alt-titles", action="store_true", help="rebuild data/ml_alt_titles.tsv from data/ml-100k/u.item and stop")
    args = ap.parse_args()
    if args.explain_unmatched:
        if not load_key():
            sys.exit("No TMDB key found.")
        return explain_unmatched()
    if args.explain:
        if not load_key():
            sys.exit("No TMDB key found.")
        return explain(args.explain[0], int(args.explain[1]))
    if args.write_alt_titles:
        if not os.path.isfile(ITEM):
            sys.exit("Needs data/ml-100k/u.item")
        return write_alt_file()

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

    counts = {"exact": 0, "year+1": 0, "fuzzy": 0, "subtitle": 0, "override": 0, "have": 0, "skipped": 0, "none": 0, "error": 0}
    review, unmatched, issues = [], [], []
    try:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            for n, (m, up, how, problems) in enumerate(pool.map(lambda m: safe_work(tmdb, m, args, overrides, alts), todo), 1):
                counts[how] = counts.get(how, 0) + 1
                m.update(up)
                label = "%s %s (%s)" % (m["id"], m["title"], m.get("year"))
                if how in ("none", "error"):
                    unmatched.append("%s   %s" % (label, "; ".join(problems)))
                elif how in ("year+1", "fuzzy", "subtitle", "override"):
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
    print("\nMatched exactly: %d   year off by one: %d   near-identical title: %d   looser title rule: %d   by override: %d   already done: %d   NOT matched: %d   network errors: %d" % (
        counts["exact"], counts["year+1"], counts["fuzzy"], counts["subtitle"], counts["override"], counts["have"], counts["none"], counts["error"]))
    print("With poster: %d   with banner: %d   with trailer: %d   (of %d titles)" % (
        sum(1 for m in todo if m.get("poster")), sum(1 for m in todo if m.get("backdrop")),
        sum(1 for m in todo if m.get("trailer")), len(todo)))
    print("Report: data/enrich_report.txt  (unmatched titles and matches worth a look)")
    print("Verify with:  python tools/fetch_posters.py --check")


if __name__ == "__main__":
    main()
