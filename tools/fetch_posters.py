"""
Download missing movie posters from TMDB into the images/ folder.

Use build_catalog.py to create the big catalog. Use THIS script when you add titles by hand to
data/movies.js, retry posters that failed, or verify everything with --check.
After this runs, the website only uses local files (images/...). It never contacts TMDB.

Setup (once)
  1. Free TMDB account -> Settings -> API -> request a key (Developer, personal/educational use).
  2. pip install requests
  3. Give the script your key WITHOUT putting it in any website file. Either:
       - create a file named .env in the project folder containing:  TMDB_KEY=your_key_here
         (.env is listed in .gitignore, so git will not upload it), or
       - set it for one run:
           Windows PowerShell:  $env:TMDB_KEY="your_key_here"
           Mac / Linux / Colab: export TMDB_KEY=your_key_here
     Either the "API Key (v3 auth)" or the long "API Read Access Token" works.

Usage (from the project folder)
  python tools/fetch_posters.py            download posters that are missing
  python tools/fetch_posters.py --force    download every poster again
  python tools/fetch_posters.py --check    no network: verify every poster file exists

Adding a title by hand: add an entry to data/movies.js (then run `python tools/catalog_db.py import`) with a unique "id", "title", "year" and
`poster: ""`. For a TV show also add `"media": "tv"`. The script finds it on TMDB by title and year,
saves images/<id>.jpg and sets `poster`. Titles TMDB cannot find keep `poster: ""` and the site
shows images/fallback.svg. Nothing else in the file is changed.
"""
import argparse
import os
import re
import sys
import time

from catalog_db import load_catalog, save_catalog
from tmdb_common import IMG_DIR, ROOT, Tmdb, load_key


def slug(title):
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:40] or "movie"


def local_name(m):
    if re.fullmatch(r"[A-Za-z0-9_-]+", str(m["id"])) and not str(m["id"]).isdigit():
        return "%s.jpg" % m["id"]                    # e.g. movie-27205.jpg
    return "%s-%s.jpg" % (str(m["id"]).zfill(2), slug(m["title"]))   # older numeric ids


def find_poster_path(tmdb, m):
    media = m.get("media", "movie")
    if m.get("tmdbId"):                              # catalog entries: exact lookup by TMDB id
        data = tmdb.json("%s/%s" % (media, m["tmdbId"]), language="en-US")
        return (data or {}).get("poster_path")
    year_key = "year" if media == "movie" else "first_air_date_year"
    date_key = "release_date" if media == "movie" else "first_air_date"
    for extra in ({year_key: m.get("year")}, {}):    # second try without the year
        data = tmdb.json("search/" + media, query=m["title"], include_adult="false", **extra)
        hits = [h for h in (data or {}).get("results", []) if h.get("poster_path")]
        exact = [h for h in hits if str(h.get(date_key, ""))[:4] == str(m.get("year"))]
        if exact or hits:
            return (exact or hits)[0]["poster_path"]
    return None


def check(movies):
    bad = 0
    if not os.path.isfile(os.path.join(IMG_DIR, "fallback.svg")):
        print("MISSING images/fallback.svg")
        bad += 1
    have = fallback = 0
    for m in movies:
        p = m.get("poster", "")
        if not p:
            fallback += 1
            print("  fallback  %s (no poster set)" % m["title"])
        elif p.startswith(("http://", "https://")):
            bad += 1
            print("  REMOTE    %s -> %s (run the script to download it)" % (m["title"], p))
        elif not os.path.isfile(os.path.join(ROOT, p)):
            bad += 1
            print("  MISSING   %s -> %s" % (m["title"], p))
        else:
            have += 1
        b = m.get("backdrop", "")
        if b and not os.path.isfile(os.path.join(ROOT, b)):
            bad += 1
            print("  MISSING   %s banner -> %s" % (m["title"], b))
    print("\n%d titles, %d local posters OK, %d using the fallback image, %d problems." % (len(movies), have, fallback, bad))
    return 1 if bad else 0


def main():
    ap = argparse.ArgumentParser(description="Download missing TMDB posters into images/")
    ap.add_argument("--force", action="store_true", help="download every poster again")
    ap.add_argument("--check", action="store_true", help="verify local poster files (no network)")
    ap.add_argument("--size", default="w342", choices=["w342", "w500", "w780"], help="poster width")
    args = ap.parse_args()

    movies = load_catalog()                          # from data/catalog.db if it exists, else data/movies.js
    if args.check:
        sys.exit(check(movies))

    key = load_key()
    if not key:
        sys.exit("No TMDB key found. Put TMDB_KEY=... in a .env file or set the TMDB_KEY variable "
                 "(see the top of this file).")
    tmdb = Tmdb(key)
    os.makedirs(IMG_DIR, exist_ok=True)

    got, skipped, missing = 0, 0, []
    try:
        for i, m in enumerate(movies, 1):
            name = local_name(m)
            rel, dest = "images/" + name, os.path.join(IMG_DIR, name)
            if not args.force and m.get("poster") == rel and os.path.isfile(dest):
                skipped += 1
                continue
            tag = "[%d/%d] %s" % (i, len(movies), m["title"])
            try:
                path = find_poster_path(tmdb, m)
                if not path:
                    raise RuntimeError("no poster found on TMDB")
                tmdb.download(path, args.size, dest)
            except RuntimeError as e:
                print("%s: FAILED (%s)" % (tag, tmdb.scrub(e)))
                missing.append(m["title"])
                if not os.path.isfile(dest):
                    m["poster"] = ""                 # site will show images/fallback.svg
                continue
            m["poster"] = rel
            got += 1
            print(tag + ": ok")
            time.sleep(0.05)                         # stay well under TMDB's rate limit
    finally:
        save_catalog(movies)                         # saves progress even if interrupted

    print("\nDownloaded %d, already had %d, no poster for %d." % (got, skipped, len(missing)))
    if missing:
        print("These will show the fallback image:", ", ".join(missing[:30]) + (" ..." if len(missing) > 30 else ""))
    print("Verify with:  python tools/fetch_posters.py --check")


if __name__ == "__main__":
    main()
