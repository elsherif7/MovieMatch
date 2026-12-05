"""Shared helpers for the MovieMatch tools (TMDB client, movies.js read/write). Not part of the website."""
import json
import os
import sys
import threading
import time

try:
    import requests
except ImportError:
    requests = None

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
DATA = os.path.join(ROOT, "data", "movies.js")
IMG_DIR = os.path.join(ROOT, "images")
API = "https://api.themoviedb.org/3/"
IMG_BASE = "https://image.tmdb.org/t/p/"


# ---------- data/movies.js (one movie per line, so it stays readable and diff-friendly) ----------
def read_movies():
    raw = open(DATA, encoding="utf-8").read()
    at = raw.index("window.MOVIES_DATA")
    header = raw[:at]
    movies = json.loads(raw[raw.index("[", at): raw.rindex("]") + 1])
    return header, movies


def write_movies(header, movies):
    body = "[\n" + ",\n".join(json.dumps(m, ensure_ascii=False) for m in movies) + "\n]"
    tmp = DATA + ".tmp"
    open(tmp, "w", encoding="utf-8").write(header + "window.MOVIES_DATA = " + body + ";\n")
    os.replace(tmp, DATA)


# ---------- key handling: env var or .env only. Never printed, never written to any file. ----------
def load_key():
    key = os.environ.get("TMDB_KEY", "").strip()
    env = os.path.join(ROOT, ".env")
    if not key and os.path.isfile(env):
        for line in open(env, encoding="utf-8"):
            line = line.strip()
            if line.startswith("TMDB_KEY="):
                key = line.split("=", 1)[1].strip().strip('"').strip("'")
    return key


class Tmdb:
    def __init__(self, key):
        if requests is None:
            sys.exit("The 'requests' package is missing. Install it with:  pip install requests")
        self.key = key
        self._local = threading.local()          # one HTTP session per thread

    @property
    def session(self):
        if not hasattr(self._local, "s"):
            self._local.s = requests.Session()
        return self._local.s

    def scrub(self, text):
        return str(text).replace(self.key, "***")   # requests errors can contain the full URL

    def get(self, url, params=None):
        is_api = url.startswith(API)
        headers, query = None, dict(params or {})
        if is_api:                                   # the key is only ever sent to the API host
            if self.key.startswith("eyJ"):
                headers = {"Authorization": "Bearer " + self.key}
            else:
                query["api_key"] = self.key
        last = "unknown error"
        for attempt in range(3):
            try:
                r = self.session.get(url, params=query or None, headers=headers, timeout=30)
            except requests.RequestException as e:
                last = self.scrub(e)
                time.sleep(1 + attempt)
                continue
            if r.status_code in (429, 500, 502, 503, 504):
                last = "HTTP %s" % r.status_code
                time.sleep(2 * (attempt + 1))
                continue
            if r.status_code == 401:
                sys.exit("TMDB rejected the key (HTTP 401). Check TMDB_KEY.")
            return r
        raise RuntimeError(last)

    def json(self, path, **params):
        """GET an API path and return parsed JSON, or None if TMDB says 404."""
        r = self.get(API + path, params)
        if r.status_code == 404:
            return None
        if r.status_code != 200:
            raise RuntimeError("HTTP %s from %s" % (r.status_code, path))
        return r.json()

    def download(self, poster_path, size, dest):
        r = self.get(IMG_BASE + size + poster_path)
        ctype = r.headers.get("content-type", "")
        if r.status_code != 200 or not ctype.startswith("image/") or len(r.content) < 1000:
            raise RuntimeError("bad image response (HTTP %s)" % r.status_code)
        tmp = dest + ".tmp"
        open(tmp, "wb").write(r.content)
        os.replace(tmp, dest)
