"""
Local SQLite copy of the MovieMatch catalog: data/catalog.db

Once this file exists it is the SOURCE OF TRUTH. data/movies.js (what the website reads, because a
web page cannot open a SQLite file) is generated from it. build_catalog.py and fetch_posters.py
keep both in sync for you. Nothing to install: sqlite3 comes with Python.

Commands (from the project folder)
  python tools/catalog_db.py stats     counts: titles per type, posters, embeddings
  python tools/catalog_db.py export    database -> data/movies.js   (after you change the database)
  python tools/catalog_db.py import    data/movies.js -> database   (after you edit movies.js by hand)
  python tools/catalog_db.py remove movie-27205 tv-1399 ...   delete titles and keep them out of future builds

Tables
  titles(id, tmdb_id, media, category, title, year, rating, overview, poster, backdrop, is_new, position, embedding, studios, trailer)
  genres(title_id, ord, genre)           one row per genre of a title, `ord` keeps the order

Use it from your model (Python):
  import sqlite3, pandas as pd
  db = sqlite3.connect("data/catalog.db")
  titles = pd.read_sql("SELECT * FROM titles", db)
  genres = pd.read_sql("SELECT * FROM genres", db)

Save model output for the website (all titles or none, see README), then export:
  import json
  db.executemany("UPDATE titles SET embedding = ? WHERE id = ?",
                 [(json.dumps([float(x) for x in vec]), tid) for tid, vec in embeddings.items()])
  db.commit()
  # then run:  python tools/catalog_db.py export
"""
import json
import os
import sqlite3
import sys
from collections import defaultdict

from tmdb_common import DATA, ROOT, read_movies, write_movies

DB = os.path.join(ROOT, "data", "catalog.db")
JS_HEADER = ("// Generated from data/catalog.db by tools/catalog_db.py. Change the database, then run\n"
             "// `python tools/catalog_db.py export`. If you edit this file by hand, run `... import` instead.\n")
SCHEMA = """
CREATE TABLE IF NOT EXISTS titles (
  id TEXT PRIMARY KEY, tmdb_id INTEGER, media TEXT, category TEXT, title TEXT NOT NULL, year INTEGER,
  rating REAL, overview TEXT, poster TEXT NOT NULL DEFAULT '', backdrop TEXT NOT NULL DEFAULT '',
  is_new INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0, embedding TEXT, studios TEXT, trailer TEXT);
CREATE TABLE IF NOT EXISTS genres (
  title_id TEXT NOT NULL REFERENCES titles(id) ON DELETE CASCADE, ord INTEGER NOT NULL, genre TEXT NOT NULL,
  PRIMARY KEY (title_id, genre));
CREATE INDEX IF NOT EXISTS idx_titles_category ON titles(category);
"""


def connect():
    conn = sqlite3.connect(DB)
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    if "backdrop" not in [r[1] for r in conn.execute("PRAGMA table_info(titles)")]:   # database from an older version
        conn.execute("ALTER TABLE titles ADD COLUMN backdrop TEXT NOT NULL DEFAULT ''")
        conn.commit()
    if "studios" not in [r[1] for r in conn.execute("PRAGMA table_info(titles)")]:
        conn.execute("ALTER TABLE titles ADD COLUMN studios TEXT")
        conn.commit()
    if "trailer" not in [r[1] for r in conn.execute("PRAGMA table_info(titles)")]:
        conn.execute("ALTER TABLE titles ADD COLUMN trailer TEXT")
        conn.commit()
    return conn


def save(movies):
    """Write the whole catalog to the database (adds, updates and removes rows). Keeps saved embeddings."""
    conn = connect()
    with conn:
        old = {r[0]: r[1:] for r in conn.execute("SELECT id, embedding, backdrop, studios, trailer FROM titles")}
        conn.execute("CREATE TEMP TABLE keep (id TEXT PRIMARY KEY)")
        conn.executemany("INSERT OR IGNORE INTO keep VALUES (?)", [(str(m["id"]),) for m in movies])
        conn.execute("DELETE FROM titles WHERE id NOT IN (SELECT id FROM keep)")
        for pos, m in enumerate(movies):
            tid = str(m["id"])
            kept = old.get(tid, (None, "", None, None))
            emb = json.dumps(m["embedding"]) if m.get("embedding") is not None else kept[0]
            back = m["backdrop"] if "backdrop" in m else kept[1]
            stu = json.dumps(m["studios"]) if "studios" in m else kept[2]
            trl = (m.get("trailer") or "") if "trailer" in m else kept[3]
            conn.execute(
                "INSERT OR REPLACE INTO titles (id, tmdb_id, media, category, title, year, rating, overview, poster, backdrop, is_new, position, embedding, studios, trailer)"
                " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (tid, m.get("tmdbId"), m.get("media"), m.get("category"), m["title"], m.get("year"), m.get("rating"),
                 m.get("overview", ""), m.get("poster", ""), back or "", 1 if m.get("isNew") else 0, pos, emb, stu, trl))
            conn.execute("DELETE FROM genres WHERE title_id = ?", (tid,))
            conn.executemany("INSERT OR IGNORE INTO genres (title_id, ord, genre) VALUES (?,?,?)",
                             [(tid, i, g) for i, g in enumerate(m.get("genres") or [])])
    conn.close()


def load():
    conn = connect()
    genres = defaultdict(list)
    for tid, g in conn.execute("SELECT title_id, genre FROM genres ORDER BY title_id, ord"):
        genres[tid].append(g)
    movies = []
    for (tid, tmdb, media, cat, title, year, rating, overview, poster, backdrop, is_new, emb, stu, trl) in conn.execute(
            "SELECT id, tmdb_id, media, category, title, year, rating, overview, poster, backdrop, is_new, embedding, studios, trailer"
            " FROM titles ORDER BY position, rowid"):
        m = {"id": tid}
        for k, v in (("tmdbId", tmdb), ("media", media), ("category", cat)):
            if v is not None:
                m[k] = v
        m.update({"title": title, "year": year, "genres": genres.get(tid, [])})
        if rating is not None:
            m["rating"] = rating
        m.update({"overview": overview or "", "poster": poster or ""})
        if backdrop:
            m["backdrop"] = backdrop
        if stu is not None:
            m["studios"] = json.loads(stu)
        if trl:
            m["trailer"] = trl
        m["isNew"] = bool(is_new)
        if emb:
            m["embedding"] = json.loads(emb)
        movies.append(m)
    conn.close()
    return movies


def export_js():
    write_movies(JS_HEADER, load())
    t = os.path.getmtime(DATA)
    os.utime(DB, (t, t))            # so the "movies.js was edited by hand" check stays quiet


def load_catalog():
    """The catalog for the tools: from the database if it exists, otherwise from movies.js."""
    if os.path.isfile(DB):
        if os.path.isfile(DATA) and os.path.getmtime(DATA) > os.path.getmtime(DB) + 2:
            sys.exit("data/movies.js was edited after data/catalog.db, so the two disagree.\n"
                     "  Keep your edits to movies.js:  python tools/catalog_db.py import\n"
                     "  Discard them:                  python tools/catalog_db.py export")
        return load()
    return read_movies()[1]


def save_catalog(movies):
    save(movies)
    export_js()


def stats():
    if not os.path.isfile(DB):
        sys.exit("No database yet. Run build_catalog.py (or `catalog_db.py import`) first.")
    conn = connect()
    n = conn.execute("SELECT COUNT(*) FROM titles").fetchone()[0]
    print("%d titles in data/catalog.db" % n)
    for cat, c in conn.execute("SELECT COALESCE(category, '(none)'), COUNT(*) FROM titles GROUP BY 1 ORDER BY 2 DESC"):
        print("  %-16s %d" % (cat, c))
    print("posters saved:   %d   (no poster: %d)" % tuple(conn.execute(
        "SELECT SUM(poster <> ''), SUM(poster = '') FROM titles").fetchone()))
    print("banner images:   %d" % conn.execute("SELECT SUM(backdrop <> '') FROM titles").fetchone()[0])
    print("with trailer:    %d" % conn.execute("SELECT SUM(COALESCE(trailer, '') <> '') FROM titles").fetchone()[0])
    print("marked new:      %d" % conn.execute("SELECT SUM(is_new) FROM titles").fetchone()[0])
    print("with embedding:  %d" % conn.execute("SELECT COUNT(embedding) FROM titles").fetchone()[0])
    print("genre rows:      %d" % conn.execute("SELECT COUNT(*) FROM genres").fetchone()[0])
    conn.close()


def remove(ids):
    """Delete titles from the catalog and add them to data/blocklist.txt so build_catalog.py skips them next time."""
    if not os.path.isfile(DB):
        sys.exit("No database yet. Run build_catalog.py (or `catalog_db.py import`) first.")
    movies = load()
    gone = [m for m in movies if str(m["id"]) in ids]
    missing = [i for i in ids if i not in {str(m["id"]) for m in gone}]
    if gone:
        save([m for m in movies if str(m["id"]) not in ids])
        export_js()
        with open(os.path.join(ROOT, "data", "blocklist.txt"), "a", encoding="utf-8") as f:
            for m in gone:
                f.write("%s   # %s\n" % (m["id"], m["title"]))
    for m in gone:
        print("Removed %s (%s)" % (m["title"], m["id"]))
    for i in missing:
        print("Not in the catalog: %s" % i)
    if gone:
        print("Their poster files in images/ are no longer used. You can delete them or leave them.")


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "stats":
        stats()
    elif cmd == "export":
        if not os.path.isfile(DB):
            sys.exit("No database yet. Run build_catalog.py (or `catalog_db.py import`) first.")
        export_js()
        print("Wrote %d titles to data/movies.js" % len(load()))
    elif cmd == "remove":
        if len(sys.argv) < 3:
            sys.exit("Give one or more ids, e.g.  python tools/catalog_db.py remove movie-27205")
        remove(set(sys.argv[2:]))
    elif cmd == "import":
        movies = read_movies()[1]
        save(movies)
        export_js()
        print("Imported %d titles from data/movies.js into data/catalog.db" % len(movies))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
