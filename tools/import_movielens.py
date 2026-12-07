"""
Replace the whole catalog with the movies of MovieLens 100K (1,681 movies, all from 1998 or earlier).

  python tools/import_movielens.py                       reads data/ml-100k/u.item and u.data
  python tools/import_movielens.py --dir path/to/ml-100k use another folder

Get the dataset yourself from https://grouplens.org/datasets/movielens/100k/ (ml-100k.zip) and unzip it into
data/ml-100k/. GroupLens does not allow the data to be redistributed without permission, so those raw files are
not part of this project (data/ml-100k/ is in .gitignore).

What it does
  - Every title becomes a "Movie" with id "ml-<MovieLens id>" (so a trained model can map its item ids back).
  - Titles are cleaned: "Shawshank Redemption, The (1994)" -> "The Shawshank Redemption", 1994.
  - Genres are the MovieLens ones ("unknown" is dropped). There are no series and no separate animation type.
  - The order is by number of ratings in u.data (most rated first), so "Popular right now" really is popular.
  - MovieLens has no plot text, posters or trailers, so overview and poster stay empty until you fetch them.
  - This REPLACES data/catalog.db and data/movies.js. Embeddings in the database are dropped with the old titles.

Cite: F. Maxwell Harper and Joseph A. Konstan. 2015. The MovieLens Datasets: History and Context. ACM TiiS 5(4), 19.
"""
import argparse
import os
import re
import sys
from collections import Counter

from catalog_db import save_catalog
from tmdb_common import ROOT

GENRES = ["unknown", "Action", "Adventure", "Animation", "Children's", "Comedy", "Crime", "Documentary", "Drama",
          "Fantasy", "Film-Noir", "Horror", "Musical", "Mystery", "Romance", "Sci-Fi", "Thriller", "War", "Western"]
ARTICLES = "The|A|An|Il|La|Le|Les|Das|Der|Die|El|Los|Las|Lo|De|Den|Det|Een|Un|Une|Het"


def clean_title(raw):
    """'Boot, Das (1981)' -> ('Das Boot', 1981). Returns (None, None) if there is no year."""
    t = raw.strip()
    m = re.search(r"\((\d{4})\)(?:\s*\(V\))?\s*$", t)          # "(1995)" or "(1995) (V)" (video release)
    if not m:
        return None, None
    year, t = int(m.group(1)), t[:m.start()].strip()
    t = re.split(r"\s+\(", t, maxsplit=1)[0].strip()           # drop the alternative title: "Seven (Se7en)" -> "Seven"
    a = re.fullmatch(r"(.+), (%s)" % ARTICLES, t)              # "Postino, Il" -> "Il Postino"
    if a:
        t = "%s %s" % (a.group(2), a.group(1))
    return t, year


def main():
    ap = argparse.ArgumentParser(description="Replace the catalog with the MovieLens 100K movies")
    ap.add_argument("--dir", default=os.path.join(ROOT, "data", "ml-100k"), help="folder holding u.item and u.data")
    args = ap.parse_args()
    item, data = os.path.join(args.dir, "u.item"), os.path.join(args.dir, "u.data")
    for f in (item, data):
        if not os.path.isfile(f):
            sys.exit("Missing %s\nDownload ml-100k.zip from https://grouplens.org/datasets/movielens/100k/ and unzip it into data/ml-100k/" % f)

    votes = Counter()
    with open(data, encoding="latin-1") as fh:
        for line in fh:
            parts = line.split("\t")
            if len(parts) >= 3:
                votes[parts[1]] += 1

    movies, skipped = [], []
    with open(item, encoding="latin-1") as fh:
        for line in fh:
            f = line.rstrip("\r\n").split("|")
            if len(f) != 24:
                continue
            title, year = clean_title(f[1])
            if not title:                                       # MovieLens id 267 is a placeholder called "unknown"
                skipped.append(f[1].strip())
                continue
            genres = [g for g, flag in zip(GENRES, f[5:]) if flag == "1" and g != "unknown"]
            movies.append({"id": "ml-" + f[0], "media": "movie", "category": "Movie", "title": title, "year": year,
                           "genres": genres, "overview": "", "poster": "", "isNew": False})
    if not movies:
        sys.exit("No movies found in %s. Is it the MovieLens 100K u.item file?" % item)

    movies.sort(key=lambda m: (-votes[m["id"][3:]], int(m["id"][3:])))   # most rated first, ties by MovieLens id
    save_catalog(movies)
    print("Saved %d MovieLens 100K movies to data/catalog.db and data/movies.js" % len(movies))
    if skipped:
        print("Skipped (no release year): " + ", ".join(skipped))
    print("Most rated: " + ", ".join(m["title"] for m in movies[:5]))
    print("Next: python tools/catalog_db.py stats")


if __name__ == "__main__":
    main()
