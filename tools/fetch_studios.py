"""
Add studio / network names to the catalog you already have (no need to rebuild it), so the website can search by company.

  python tools/fetch_studios.py            fill in titles that have no studios yet
  python tools/fetch_studios.py --force    fetch every title again

Needs your TMDB key (.env or the TMDB_KEY variable), same as the other tools. Takes about a minute.
"""
import argparse
import sys

from catalog_db import load_catalog, save_catalog
from studios import fill
from tmdb_common import Tmdb, load_key


def main():
    ap = argparse.ArgumentParser(description="Add studio names to the catalog")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    key = load_key()
    if not key:
        sys.exit("No TMDB key found. Put TMDB_KEY=... in a .env file or set the TMDB_KEY variable.")
    movies = load_catalog()
    n = fill(Tmdb(key), movies, force=args.force)
    save_catalog(movies)
    have = sum(1 for m in movies if m.get("studios"))
    print("Fetched studios for %d titles. %d of %d titles now have at least one studio." % (n, have, len(movies)))


if __name__ == "__main__":
    main()
