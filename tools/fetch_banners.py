"""
Download the wide banner picture (the big image behind the poster in a title's detail sheet) for every title that is missing it.

  python tools/fetch_banners.py            download banners that are missing
  python tools/fetch_banners.py --force    download every banner again

Needs your TMDB key (.env or the TMDB_KEY variable), same as the other tools. Saves images/backdrops/<id>.jpg (about 60 MB for 500 titles).
Titles TMDB has no banner for get an empty banner, and the site shows the blurred poster behind the small poster instead.
"""
import argparse
import os
import sys
import time

from catalog_db import load_catalog, save_catalog
from tmdb_common import IMG_DIR, ROOT, Tmdb, load_key


def main():
    ap = argparse.ArgumentParser(description="Download missing banner images")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--size", default="w780", choices=["w300", "w780", "w1280"])
    args = ap.parse_args()
    key = load_key()
    if not key:
        sys.exit("No TMDB key found. Put TMDB_KEY=... in a .env file or set the TMDB_KEY variable.")
    tmdb = Tmdb(key)
    bdir = os.path.join(IMG_DIR, "backdrops")
    os.makedirs(bdir, exist_ok=True)
    movies = load_catalog()
    got = skipped = none = 0
    try:
        for i, m in enumerate(movies, 1):
            rel = "images/backdrops/%s.jpg" % m["id"]
            dest = os.path.join(ROOT, rel)
            if not args.force and os.path.isfile(dest):
                m["backdrop"] = rel
                skipped += 1
                continue
            if not m.get("tmdbId"):
                continue
            try:
                data = tmdb.json("%s/%s" % (m.get("media", "movie"), m["tmdbId"]), language="en-US") or {}
                path = data.get("backdrop_path")
                if not path:
                    m["backdrop"] = ""
                    none += 1
                    print("[%d/%d] %s: no banner on TMDB" % (i, len(movies), m["title"]))
                    continue
                tmdb.download(path, args.size, dest)
            except RuntimeError as e:
                print("[%d/%d] %s: FAILED (%s)" % (i, len(movies), m["title"], tmdb.scrub(e)))
                continue
            m["backdrop"] = rel
            got += 1
            print("[%d/%d] %s: ok" % (i, len(movies), m["title"]))
            time.sleep(0.05)
    finally:
        save_catalog(movies)
    print("\nDownloaded %d, already had %d, no banner for %d." % (got, skipped, none))


if __name__ == "__main__":
    main()
