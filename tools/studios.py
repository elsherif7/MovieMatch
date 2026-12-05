"""
Add studio / network names (Disney, Pixar, Marvel, Warner Bros., HBO, Netflix, ...) to every title, so people can
search by company on the website. One TMDB "details" request per title; saved in the database like everything else.
Used by build_catalog.py (automatically) and by fetch_studios.py (for a catalog you already have).
"""
from concurrent.futures import ThreadPoolExecutor


def studio_names(media, data):
    names = []
    if media == "tv":                                # TV: the channel / service first (HBO, Netflix, BBC ...)
        names += [n.get("name") for n in data.get("networks") or []]
    names += [c.get("name") for c in data.get("production_companies") or []]
    out = []
    for n in names:
        if n and n not in out:
            out.append(n)
    return out[:5]


def fill(tmdb, movies, force=False, log=print):
    """Set m["studios"] (a list, maybe empty) on titles that do not have it yet. Returns how many were fetched."""
    todo = [m for m in movies if m.get("tmdbId") and (force or "studios" not in m)]
    if not todo:
        return 0

    def one(m):
        try:
            data = tmdb.json("%s/%s" % (m.get("media", "movie"), m["tmdbId"]), language="en-US") or {}
            return m, studio_names(m.get("media", "movie"), data)
        except RuntimeError:
            return m, None                           # try again next run

    done = 0
    with ThreadPoolExecutor(max_workers=6) as ex:
        for i, (m, names) in enumerate(ex.map(one, todo), 1):
            if names is not None:
                m["studios"] = names
                done += 1
            if i % 200 == 0:
                log("  studios: %d / %d" % (i, len(todo)))
    return done
