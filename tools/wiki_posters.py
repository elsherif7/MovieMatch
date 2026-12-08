"""
Posters from Wikipedia for the titles TMDB cannot give a poster (the ones still on the fallback tile).

  python tools/wiki_posters.py            fill every title that has no poster
  python tools/wiki_posters.py --dry-run  show what it would pick, change nothing
  python tools/wiki_posters.py --explain "The Langoliers" 1995   show what Wikipedia returns for one title

For each title without a poster it searches English Wikipedia for "<title> <year> film", accepts an article only if
its title matches the movie (same words, or a "(YEAR film)" / "(film)" page) and its text mentions the year, then
saves the article's lead image (the infobox poster) to images/ml-<id>.jpg and sets the poster in the catalog.
Everything it picked is listed in data/wiki_posters_report.txt with the article link: open a few and confirm.
Wikipedia posters are low-resolution, fair-use promotional images: fine for a personal project, check the rules
before publishing. Needs: pip install requests (already used by the TMDB tools); Pillow is optional (converts to JPEG).
"""
import argparse
import io
import os
import re
import sys
import unicodedata

import requests

from catalog_db import load_catalog, save_catalog
from tmdb_common import IMG_DIR, ROOT

API = "https://en.wikipedia.org/w/api.php"
HEADERS = {"User-Agent": "MovieMatch-personal-project/1.0 (poster lookup; https://github.com/elsherif7)"}


def norm(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower().replace("&", " and ")
    s = re.sub(r"[^a-z0-9 ]+", " ", s.replace("'", ""))
    s = re.sub(r"^(the|a|an) ", "", " ".join(s.split()))
    return s


def page_ok(page, title, year):
    """Is this Wikipedia page the film (or TV film/miniseries) we want?"""
    name = re.sub(r"\s*\((?:[^()]*\b(?:film|miniseries|movie)|\d{4}[^()]*)\)\s*$", "", page.get("title", ""))
    if norm(name) != norm(title) and norm(name) != norm(re.sub(r"^.*?'s ", "", title)):   # "Stephen King's The Langoliers"
        return False
    text = page.get("extract", "")
    return str(year) in text or str(year) in page.get("title", "") or str(year - 1) in text or str(year + 1) in text


def poster_url(session, page_title, debug=False):
    """The infobox image of an article. (pageimages skips non-free images, and film posters are non-free.)"""
    r = session.get(API, params={"action": "query", "format": "json", "prop": "revisions", "rvprop": "content", "rvslots": "main",
                                 "titles": page_title, "redirects": 1}, headers=HEADERS, timeout=30)
    r.raise_for_status()
    page = next(iter((r.json().get("query") or {}).get("pages", {}).values()), {})
    wikitext = ((page.get("revisions") or [{}])[0].get("slots", {}).get("main", {}) or {}).get("*", "")
    m = re.search(r"\|\s*(?:image|poster|image_name)\s*=\s*(?:\[\[)?(?:File:|Image:)?([^\n|\]]+?\.(?:jpe?g|png|gif|webp))", wikitext, re.I)
    if debug:
        print("   infobox image: %s" % (m.group(1).strip() if m else "none found"))
    if not m:
        return None
    r = session.get(API, params={"action": "query", "format": "json", "prop": "imageinfo", "iiprop": "url", "iiurlwidth": 500,
                                 "titles": "File:" + m.group(1).strip()}, headers=HEADERS, timeout=30)
    r.raise_for_status()
    info = next(iter((r.json().get("query") or {}).get("pages", {}).values()), {}).get("imageinfo") or [{}]
    return info[0].get("thumburl") or info[0].get("url")


def lookup(session, title, year, debug=False):
    """-> (page title, image url) or (None, None)"""
    for q in ("%s %d film" % (title, year), "%s %d" % (title, year), title + " film"):
        r = session.get(API, params={
            "action": "query", "format": "json", "generator": "search", "gsrsearch": q, "gsrlimit": 6, "gsrnamespace": 0,
            "prop": "extracts", "exintro": 1, "explaintext": 1, "exchars": 600,
        }, headers=HEADERS, timeout=30)
        r.raise_for_status()
        pages = sorted((r.json().get("query") or {}).get("pages", {}).values(), key=lambda p: p.get("index", 99))
        if debug:
            print("\nsearch %r -> HTTP %s, %d pages%s" % (q, r.status_code, len(pages), "" if pages else "   raw: " + r.text[:300]))
        for p in pages:
            ok = page_ok(p, title, year)
            if debug:
                print("   %-45.45s title-and-year %-5s %s" % (p.get("title"), ok, (p.get("extract") or "")[:50].replace("\n", " ")))
            if ok:
                url = poster_url(session, p["title"], debug)
                if url:
                    return p["title"], url
    return None, None


def save_image(session, url, dest):
    r = session.get(url, headers=HEADERS, timeout=60)
    if r.status_code != 200 or not r.headers.get("content-type", "").startswith("image/") or len(r.content) < 1000:
        raise RuntimeError("bad image response (HTTP %s)" % r.status_code)
    data = r.content
    try:
        from PIL import Image
        img = Image.open(io.BytesIO(data)).convert("RGB")
        out = io.BytesIO()
        img.save(out, "JPEG", quality=88)
        data = out.getvalue()
    except ImportError:
        pass
    tmp = dest + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, dest)


def main():
    ap = argparse.ArgumentParser(description="Fill missing posters from Wikipedia")
    ap.add_argument("--explain", nargs=2, metavar=("TITLE", "YEAR"), help="show what Wikipedia returns for one title")
    ap.add_argument("--dry-run", action="store_true", help="show what would be picked, change nothing")
    args = ap.parse_args()
    if args.explain:
        print(lookup(requests.Session(), args.explain[0], int(args.explain[1]), debug=True))
        return
    movies = load_catalog()
    todo = [m for m in movies if not m.get("poster")]
    if not todo:
        print("Every title already has a poster.")
        return
    session = requests.Session()
    lines, got = [], 0
    for m in todo:
        try:
            page, url = lookup(session, m["title"], m["year"])
            if not page:
                lines.append("NOT FOUND  %s  %s (%s)" % (m["id"], m["title"], m["year"]))
                continue
            link = "https://en.wikipedia.org/wiki/" + page.replace(" ", "_")
            if not args.dry_run:
                save_image(session, url, os.path.join(IMG_DIR, m["id"] + ".jpg"))
                m["poster"] = "images/%s.jpg" % m["id"]
            got += 1
            lines.append("%s  %s  %s (%s)  ->  %s" % ("WOULD USE" if args.dry_run else "SAVED    ", m["id"], m["title"], m["year"], link))
        except (requests.RequestException, RuntimeError) as e:
            lines.append("FAILED     %s  %s (%s)  %s" % (m["id"], m["title"], m["year"], e))
    print("\n".join(lines))
    if not args.dry_run:
        save_catalog(movies)
        with open(os.path.join(ROOT, "data", "wiki_posters_report.txt"), "w", encoding="utf-8") as f:
            f.write("# Posters taken from Wikipedia: open the links and confirm each is the right film\n" + "\n".join(lines) + "\n")
    print("\n%d of %d titles got a Wikipedia poster.%s" % (got, len(todo), "" if args.dry_run else "  Report: data/wiki_posters_report.txt"))
    print("Verify with:  python tools/fetch_posters.py --check")


if __name__ == "__main__":
    main()
