"""
Add a YouTube trailer id to every title in the catalog you already have.

  python tools/fetch_trailers.py            fill in titles that have no trailer yet
  python tools/fetch_trailers.py --force    look every title up again

Needs your TMDB key (.env or the TMDB_KEY variable), same as the other tools. Takes about a minute for 500 titles.
The website then shows a play button on each title's detail sheet and plays a very short clip (see trailerStart and
trailerSeconds in config.js).
"""
import argparse
import sys

from catalog_db import load_catalog, save_catalog
from tmdb_common import Tmdb, load_key
from trailers import fill


def main():
    ap = argparse.ArgumentParser(description="Add YouTube trailer ids to the catalog")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    key = load_key()
    if not key:
        sys.exit("No TMDB key found. Put TMDB_KEY=... in a .env file or set the TMDB_KEY variable.")
    movies = load_catalog()
    n = fill(Tmdb(key), movies, force=args.force)
    save_catalog(movies)
    have = sum(1 for m in movies if m.get("trailer"))
    print("Checked %d titles. %d of %d titles now have a trailer." % (n, have, len(movies)))


if __name__ == "__main__":
    main()
