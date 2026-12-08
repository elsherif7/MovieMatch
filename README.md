# MovieMatch (front-end)

A phone-first, streaming-style site. People pick movies they like, then get recommendations.
Plain HTML/CSS/JS, no build step. The model and the UI are separate, so you can
build the UI now and plug the trained model in later.

## Files

| File | Purpose |
|---|---|
| `index.html` | Page structure: pick, loading, results, error, detail sheet |
| `style.css` | All styling (mobile first) |
| `app.js` | UI logic. Only talks to `window.Recommender` |
| `recommender.js` | The adapter where your model plugs in |
| `config.js` | Site settings (`mode`, `minPicks`, `apiUrl`) |
| `tools/build_catalog.py` | Builds `data/movies.js` (about 1000 titles) from TMDB and downloads all posters |
| `tools/fetch_posters.py` | Fills in missing posters for titles you add by hand; `--check` verifies files |
| `tools/catalog_db.py` | The local database: `stats`, `export` (database to movies.js), `import` (movies.js to database) |
| `tools/tmdb_common.py` | Shared helper for the scripts |
| `data/catalog.db` | Local SQLite database of the catalog (created by `build_catalog.py`) |
| `images/` | Local poster files, plus `fallback.svg` for movies without a poster |
| `data/movies.js` | Movie table. Demo data until you run `build_catalog.py` |
| `.env.example`, `.gitignore` | Template for your TMDB key (kept out of git) |

## Run it

Open `index.html` in a browser, or serve the folder (`python -m http.server`).
To open it on a phone, host the folder as a static site (GitHub Pages, Netlify, Cloudflare Pages
or Hugging Face Spaces) and turn the URL into a QR code.

## Showing it to the class (QR code)

**Best: host it, then make a QR code.** Upload the folder to Netlify (drag and drop at app.netlify.com/drop),
GitHub Pages or Cloudflare Pages. Then run `npm install` once and `npm start -- https://your-site-url`
and open `http://localhost:3000/qr` for a big QR code to put on the projector. The site stays up even if your laptop dies.

**Backup: run it from your laptop.** `npm install` once, then `npm start`. It prints the address and a QR code.
Phones must be on the same wifi. If they cannot open it, campus wifi may block device-to-device traffic,
or Windows Firewall is blocking Node (allow it on private networks). A phone hotspot is not enough for 50 people.

## The 1000-title catalog

`python tools/build_catalog.py` builds the catalog from TMDB and downloads every poster into `images/`.
Default mix (1000 titles):

| Type | Count | What it is |
|---|---|---|
| Movies | 450 | Famous American and British live-action movies. No Korean, Turkish or other-language movies |
| Animation | 90 | Famous animated movies such as Toy Story |
| Series | 300 | Famous TV series from around the world |
| Recent releases | 40 | Added on top (20 movies, 20 series), marked "New" |

**The world's most famous titles (`data/must_have.txt`).** Before filling the quotas above, the builder looks up every title
in this list by name on TMDB (about 330: Titanic, Toy Story, Spirited Away, Naruto, Friends, ...). Add any title you want people
to be able to search for, one per line: `Title (year)` for a movie, `tv: Title (year)` for a series. The movie rating filter is not
applied to this list, so only list what you are happy to show. Titles TMDB cannot find are printed at the end of the build.
`--no-must-have` skips the list.

"Famous" means most rated on TMDB. Talk shows, reality and news are left out. The pick screen has a filter for each type plus
genre filters, and the results page has a row for each type.

**Suitable for a university.** By default movies are limited to US rating **PG-13 or lower**, and TV titles rated TV-MA
(or 18+ in another country) are dropped. Use `--max-rating G|PG|PG-13|R|any` to change it. This is a filter, not a review:
TMDB's ratings are not perfect, and TV titles with no rating on TMDB cannot be checked (the build lists them at the end).
Skim the catalog before you present. To remove a title for good:

- `python tools/catalog_db.py remove movie-27205 tv-1399` deletes it now and adds it to `data/blocklist.txt`, or
- add its id (or exact title) to `data/blocklist.txt`, one per line (`#` starts a comment), then rebuild.

**Steps**
1. Setup is in "Posters" below (free key in `.env`, `pip install requests`).
2. Try a small run first: `python tools/build_catalog.py --movies 20 --animation 5 --anime-movies 3 --anime-series 3 --series 10 --korean 5 --turkish 5 --new 4`
3. Then the full run: `python tools/build_catalog.py --prune` (about 5-10 minutes, about 30 MB of posters at the default `w342` size).
4. `python tools/fetch_posters.py --check`, then deploy `data/movies.js` and `images/`.

It replaces the catalog (a hand-made `data/movies.js` is saved as `data/movies.previous.js`). Change the mix with
`--movies`, `--animation`, `--anime-movies`, `--anime-series`, `--series`, `--korean`, `--turkish`, `--new`. Re-running skips posters you already have.
If TMDB has fewer titles than you asked for under the rules, the build says so.

## Local database (`data/catalog.db`)

`build_catalog.py` saves everything it fetches from TMDB into a local SQLite database, `data/catalog.db`, so your Python code
can read it. Nothing to install (`sqlite3` comes with Python). Browse it with the free "DB Browser for SQLite" if you like.

- **The database is the source of truth.** A web page cannot open a SQLite file, so `data/movies.js` is generated from it
  (`build_catalog.py` and `fetch_posters.py` do this for you). Run `python tools/catalog_db.py export` after you change the database.
- **Tables:** `titles(id, tmdb_id, media, category, title, year, rating, overview, poster, is_new, position, embedding)` and
  `genres(title_id, ord, genre)` (one row per genre).
- **Use it in your model:**
  ```python
  import sqlite3, pandas as pd
  db = sqlite3.connect("data/catalog.db")
  titles = pd.read_sql("SELECT * FROM titles", db)
  genres = pd.read_sql("SELECT * FROM genres", db)
  ```
- **Save your model's vectors for the website:**
  ```python
  import json
  db.executemany("UPDATE titles SET embedding = ? WHERE id = ?", [(json.dumps([float(x) for x in vec]), tid) for tid, vec in emb.items()])
  db.commit()          # then: python tools/catalog_db.py export
  ```
  Give **every** title an embedding or none: the site only uses embeddings when all titles have one, otherwise it uses its built-in matcher.
  Embeddings stay in the database when you re-run `build_catalog.py`, for titles that remain in the catalog.
- **If you edit `data/movies.js` by hand,** run `python tools/catalog_db.py import` before the other tools. They stop with a message if
  `movies.js` is newer than the database, so a hand edit is never overwritten by accident.
- `python tools/catalog_db.py stats` shows counts per type, posters and embeddings. Commit `data/catalog.db` with the rest if you want to keep it.

## Banners (optional, nicer big header on desktop)

`python tools/build_catalog.py --backdrops` also saves a wide banner for every title into `images/backdrops/` (about 60 MB extra).
Without it the big top banner uses the blurred poster instead. Check files with `python tools/fetch_posters.py --check`.

## How the site works

Pick 3 or more titles, then "Show my picks": a big "best match" banner, a tab per type, a numbered Top 10, rows of new releases
and "Because you liked ...". Tap any title for details and "More like this". "I like this" adds a pick and refreshes everything;
"Not for me" hides a title and sends it to the model as `disliked`. The phone back button closes the details or returns to the picks.

## Movie data contract (`data/movies.js`)

```js
window.MOVIES_DATA = [
  { id: "movie-27205", tmdbId: 27205, media: "movie",          // media: "movie" or "tv"
    category: "Movie",                                         // Movie | Animation | Anime | Series | Series
    title: "Inception", year: 2010, genres: ["Sci-Fi","Action"],
    rating: 8.4, overview: "…", poster: "images/movie-27205.jpg",
    backdrop: "images/backdrops/movie-27205.jpg",              // optional wide banner, see --backdrops
    isNew: false,
    embedding: [0.12, -0.4, …]   // optional, see below
  }, …
];
```

- `id` must be unique and is what your model refers to. `category` is optional (without it the type filters are hidden).
- `poster`: a **local** path. Leave it `""` for no poster, and the site shows `images/fallback.svg` with the title over it.
  The website never loads posters from TMDB. See "Posters" below.
- `isNew: true` puts a movie in the "New releases you might like" row (your unseen-movie story).
- Export from pandas: `open("data/movies.js","w").write("window.MOVIES_DATA = " + df.to_json(orient="records") + ";")`

## Posters (downloaded once, stored locally)

The website only reads files from `images/`. It never calls the TMDB API and never loads anything from TMDB,
so it works with no TMDB account, no key and no TMDB availability. The download is a separate one-time step you run on your own computer.

**Download posters**
1. Create a free TMDB account, then Settings -> API -> request a key (Developer, personal/educational use).
2. `pip install requests`
3. Put the key in a file named `.env` in the project folder (copy `.env.example`):
   ```
   TMDB_KEY=your_key_here
   ```
   `.env` is in `.gitignore`, so it is not uploaded to GitHub. Do not put the key in `config.js`, `app.js`, `movies.js` or any other
   website file. (Or set it for one run: PowerShell `$env:TMDB_KEY="..."`, Mac/Linux `export TMDB_KEY=...`.)
4. `python tools/build_catalog.py` for the full catalog, or `python tools/fetch_posters.py` to fill in missing posters
5. `python tools/fetch_posters.py --check` to confirm every poster file exists.
6. Commit/deploy `images/` and `data/movies.js`. Do not commit `.env`.

**When you add a title by hand**
1. Add it to `data/movies.js` (then run `python tools/catalog_db.py import`) with a unique `id`, `title`, `year` and `poster: ""` (for a TV show also `media: "tv"`).
2. Run `python tools/fetch_posters.py`. It skips posters you already have and only downloads the new ones.
3. Run `--check`, then commit/deploy the new files in `images/` and the updated `data/movies.js`.
4. A movie TMDB cannot find is listed at the end and uses `images/fallback.svg`. To use your own poster, save a JPG in `images/`
   and set that movie's `poster` to its path. Use `--force` only if you want to re-download everything.

**Attribution.** "This product uses the TMDB API but is not endorsed or certified by TMDB." The notice is kept in this README and as a
comment at the top of `index.html`, and is no longer shown on the site's pages. As far as I know, TMDB's terms ask for it to be visible
in the product, so if you publish the site, consider adding it back in a small About/Credits spot.

## Plugging in your trained model

The whole site asks one question, `Recommender.recommend(likedIds, { k, disliked })`, and never looks inside `recommender.js`, so the model is a
drop-in replacement. Title ids are MovieLens ids written `ml-<id>` (`ml-50` is Star Wars), so a model trained on MovieLens maps straight onto the
site: strip the `ml-` to get your item id and add it back on the way out. Until your model is ready, the built-in content matcher (genres, decade
and overview words) is only a stand-in; with overviews filled by `enrich_movielens.py` it works reasonably.

**Option A: browser only (most reliable for a live demo).**
Add an `embedding` array to every movie, taken from your model (item factors, or content features
mapped to factors). `recommender.js` detects it automatically and uses it instead of the demo TF-IDF.
A taste profile is the average of the picked movies' vectors, and movies are ranked by cosine similarity.
New movies get an embedding from their content, so they need no ratings.

**Option B: Python server.** In `config.js` set `mode: "api"` and `apiUrl`. Your server receives

```json
POST { "liked": ["movie-27205", "tv-1399", "movie-157336"], "disliked": ["movie-603"], "k": 5000 }
```

`disliked` holds titles the user tapped "Not for me" on (may be empty). Never return liked or disliked titles.

and returns movies best first:

```json
{ "recommendations": [ { "id": "tv-66732", "score": 0.91, "because_id": "tv-1399" }, … ] }
```

`because_id` is the picked movie that most influenced that result (used for the "Because you liked …" rows).

## Notes

- The "% match" is relative to the best result (display only), not a probability.
- The demo recommender (genre + description TF-IDF) is only a stand-in so the UI works today.
- Branding is original. Do not add Netflix or Disney names or logos.

K-dramas and Turkish series are off by default (`--korean 75 --turkish 75` brings them back; the site hides them anyway, see `HIDDEN` in `app.js`).

Anime is off by default (hidden in `app.js`; `--anime-movies 50 --anime-series 40` brings the quotas back).

**18+ titles.** The filler titles stay at PG-13 / TV-14 or lower, because TMDB has no way to flag sex scenes. 18+ titles with violence or language but no sex scenes (The Godfather, Gladiator, Breaking Bad ...) are added by name in `data/must_have.txt`; you choose each one.

## Phone experience

Bottom tab bar (Home, Movies, Series, Animation, My picks), swipeable "top 5" banner with dots, sticky type filter, numbered Top 10,
animated loading screen, drag-down detail sheet, haptic tap feedback. On a phone, "Add to Home Screen" opens it full screen like an app
(`manifest.webmanifest`, icons in `images/`).

## Publishing on GitHub Pages

1. Upload the project to a GitHub repository, but NOT the `.env` file (it holds your TMDB key; GitHub Pages shows every uploaded file to the public).
   With git, `.gitignore` already protects it. With the "upload files" button in the browser, do not drag `.env` in. `node_modules` is not needed either.
2. Repository Settings -> Pages -> Deploy from a branch -> `main` and `/ (root)` -> Save. After a minute the site is at `https://<username>.github.io/<repo>/`.
3. Put that link in a QR code (e.g. any free QR generator). Phones can open it on any network, no shared Wi-Fi needed.
4. After you re-run `build_catalog.py`, upload the changed `data/movies.js` and the new files in `images/` again.

The site uses only relative paths, so it works under `/<repo>/`. `server.js` and `npm start` are only for testing on your own computer.

## Searching by company (Disney, Marvel, HBO, Netflix ...)

Each title stores the studios / channels TMDB lists for it (`studios`). `build_catalog.py` fetches them automatically
(`--skip-studios` to skip). If you already have a catalog and do not want to rebuild, run `python tools/fetch_studios.py`
(about a minute). Without studio data the search still finds titles, years and genres, just not companies.

## Screens

Bottom bar on every page: Home, Movies, Series, Animation, Profile. Search (magnifier, top right) is its own page with recent searches,
studio and genre shortcuts. Profile shows your taste, your picks (remove with the x), hidden titles and Start over.


## Home and How it works pages

The site opens on a Home page that explains the project (the cold start problem, similar viewers versus similar stories) and a How it works page with five animated steps. Both are built in `app.js` (`aboutHome`, `aboutHow`). Tap the logo or the info button in the header to come back to them.

The "Made by" band reads from `config.js`: set `supervisor` and `team` there. Empty values are not shown, so nothing is invented.

## The catalog is the MovieLens 100K movies

`data/catalog.db` and `data/movies.js` hold only the movies of **MovieLens 100K** (1,681 movies from 1998 or earlier). There are no series
and no separate animation type, because MovieLens has neither. Ids look like `ml-<MovieLens id>` (`ml-50` is Star Wars), so a model trained
on MovieLens maps straight onto the site. Titles are ordered by number of ratings, and genres are the MovieLens ones.

To rebuild it: download `ml-100k.zip` from https://grouplens.org/datasets/movielens/100k/, unzip it into `data/ml-100k/`, then run
`python tools/import_movielens.py`. GroupLens does not allow redistribution of the raw data without permission, so `data/ml-100k/`
is in `.gitignore` and is not part of this project. Cite: F. Maxwell Harper and Joseph A. Konstan. 2015. *The MovieLens Datasets: History
and Context.* ACM TiiS 5(4), Article 19.

MovieLens has no plot text, posters or trailers, so right after the import `overview` and `poster` are empty (fallback tiles, and the built-in
matcher can only use genres and decade). Fill them in with the next step. Do **not** run `build_catalog.py` (it replaces the catalog with a TMDB one).
To remove a title: `python tools/catalog_db.py remove <id>` then `python tools/catalog_db.py export`.

### Posters, banners, trailers, overviews (TMDB lookup for the MovieLens titles)

Run once on your computer (free TMDB key in `.env`, `pip install requests`), after `import_movielens.py`:

    python tools/enrich_movielens.py --limit 20     # small trial first
    python tools/enrich_movielens.py                # everything, about 10-15 minutes, safe to stop and re-run

For each title it searches TMDB by title and release year, then saves the overview, rating, studios, poster (`images/ml-<id>.jpg`),
banner (`images/backdrops/ml-<id>.jpg`) and YouTube trailer id, exactly the fields the site already used. A match is accepted only when the title
equals the MovieLens title (ignoring case, accents, punctuation, spaces and a leading article; "Blvd" = "Boulevard", "II" = "2"; also trying MovieLens'
alternative titles from `data/ml_alt_titles.tsv`) **and** the release year is within 1 year. If nothing matches, a looser rule applies, but only for the
*same* year ("The Professional" = "Léon: The Professional", "Stephen King's The Langoliers" = "The Langoliers"). Re-running only retries titles that
have no match yet, so it is cheap to run again after an update. The closest year wins, so remakes get the right film. Anything
not matched is left empty, never guessed. Read `data/enrich_report.txt` afterwards: it lists unmatched titles, matches that were not exact, and
missing posters. Fix any title by adding `ml-123 = 456` (MovieLens id = TMDB movie id) to `data/tmdb_overrides.txt` and running the script again
(`ml-123 = 0` leaves a title without TMDB data on purpose). Size: about 35 MB of posters and 100-200 MB of banners; `--backdrop-size w300` or
`--no-backdrops` makes it lighter. Run `python tools/fetch_posters.py --check` at the end. Order matters: re-running `import_movielens.py`
wipes the TMDB data again, so run the enrich step after it.

## Trailers (very short clips)

Each title's detail sheet can show a **Trailer** button that plays a short clip inside the page, through YouTube's own embedded player
(free to embed; nothing is downloaded or copied). To add the trailers, run once on your computer:

    python tools/fetch_trailers.py

It looks up one YouTube video id per title on TMDB and saves it in `data/catalog.db` and `data/movies.js`. Titles with no trailer simply
show no button. The clip length is set in `config.js`: `trailerStart` (second to start at, default 8) and `trailerSeconds` (default 20).
The player needs the internet and a web address (GitHub Pages is fine). Opening `index.html` straight from a folder (file://) can make
YouTube refuse to play, so use the GitHub Pages link or `npm start`.

### Posters TMDB does not have

After `enrich_movielens.py`, a few obscure titles have no TMDB poster. `python tools/wiki_posters.py` fills them from the
English Wikipedia article's lead image (use `--dry-run` first). It only accepts an article whose title matches the film and
whose text mentions the year, and lists every pick with its link in `data/wiki_posters_report.txt` so you can check it.
Wikipedia posters are fair-use promotional images: fine locally, check the rules before publishing the site.

### Star ratings

Tapping a title opens a 1-5 star popup; picking a star puts the title in your picks with that rating (tap it again to change
the rating or remove it). `Recommender.recommend(likedIds, { k, disliked, ratings })` receives `ratings` as `{ "ml-50": 5, ... }`
on the same 1-5 scale as MovieLens, so a trained model can use the stars directly. The built-in local recommender weights
5 stars strongly, 3 lightly and pushes away from 1-2 stars. In API mode the same `ratings` object is sent in the POST body.
