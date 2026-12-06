"""
Find a YouTube trailer for every title (TMDB "videos" endpoint) so the website can play a very short clip in the detail sheet.
We only store the YouTube video id (for example "YoHD9XEInc0"). The website plays it through YouTube's own embedded player,
which is the free, allowed way to show a trailer. Nothing is downloaded or copied.
"""
from concurrent.futures import ThreadPoolExecutor


def pick(results):
    """The best YouTube video id from TMDB's list: an official trailer first, then any trailer, then a teaser."""
    yt = [v for v in results or [] if v.get("site") == "YouTube" and v.get("key")]
    for kind in ("Trailer", "Teaser"):
        same = [v for v in yt if v.get("type") == kind]
        same.sort(key=lambda v: (not v.get("official"), v.get("iso_639_1") != "en"))
        if same:
            return same[0]["key"]
    return ""


def fill(tmdb, movies, force=False, log=print):
    """Set m["trailer"] ("" if none found) on titles that do not have it yet. Returns how many were checked."""
    todo = [m for m in movies if m.get("tmdbId") and (force or "trailer" not in m)]
    if not todo:
        return 0

    def one(m):
        try:
            data = tmdb.json("%s/%s/videos" % (m.get("media", "movie"), m["tmdbId"]), language="en-US") or {}
            key = pick(data.get("results"))
            if not key:                              # some titles only have trailers in other languages
                data = tmdb.json("%s/%s/videos" % (m.get("media", "movie"), m["tmdbId"])) or {}
                key = pick(data.get("results"))
            return m, key
        except RuntimeError:
            return m, None                           # try again next run

    done = 0
    with ThreadPoolExecutor(max_workers=6) as ex:
        for i, (m, key) in enumerate(ex.map(one, todo), 1):
            if key is not None:
                m["trailer"] = key
                done += 1
            if i % 100 == 0:
                log("  trailers: %d / %d" % (i, len(todo)))
    return done
