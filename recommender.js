/*
 * Recommender adapter. The UI only ever calls:
 *
 *     Recommender.recommend(likedIds, { k, disliked, ratings }) -> Promise<[{ id, score, match, becauseId }]>
 *
 *  `opts.model` is "content" | "itemknn" | "als" | "hybrid" (the For You page buttons). In "api" mode it is sent as `model`.
 *  In "local" mode the trained models run in the browser using data/model_data.js.
 *
 *  `ratings` is { id: 1..5 } for the picks (the same 1-5 scale as MovieLens). A pick without a rating counts as a plain like.
 *
 * so any model can sit behind it. Two modes (set in config.js):
 *
 *  "local"  Runs in the browser. If every movie has an `embedding` array (exported
 *           from your trained model), it uses those. Otherwise it falls back to a
 *           TF-IDF vector built from genres + overview text, which is what the demo uses.
 *           Either way a movie with zero ratings can be scored, because only its
 *           content is needed (this is the "new release" case).
 *
 *  "api"    POST { liked: [ids], disliked: [ids], ratings: { id: 1..5 }, k } to CFG.apiUrl and expect
 *           { recommendations: [{ id, score, because_id }] } (sorted best first).
 */
(function () {
  "use strict";
  var CFG = window.APP_CONFIG || {};
  var STOP = new Set(("a an and the of to in on for with his her their its is are was were be by as at from that this " +
    "who whom after into out up over about than then them they he she it you your we our one two when while must can will " +
    "new finds find set sets goes").split(" "));

  var movies = [], vecs = new Map(), dense = false, ready = false;

  function key(id) { return String(id); }
  function tokens(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/)
      .filter(function (w) { return w.length > 2 && !STOP.has(w); });
  }

  // ---------- sparse (TF-IDF) vectors ----------
  function normSparse(m) {
    var s = 0; m.forEach(function (v) { s += v * v; });
    s = Math.sqrt(s) || 1;
    m.forEach(function (v, k) { m.set(k, v / s); });
    return m;
  }
  function dotSparse(a, b) {
    if (a.size > b.size) { var t = a; a = b; b = t; }
    var s = 0; a.forEach(function (v, k) { var w = b.get(k); if (w) s += v * w; });
    return s;
  }

  // ---------- dense (embedding) vectors ----------
  function normDense(v) {
    var s = 0, i; for (i = 0; i < v.length; i++) s += v[i] * v[i];
    s = Math.sqrt(s) || 1;
    var o = new Float32Array(v.length); for (i = 0; i < v.length; i++) o[i] = v[i] / s;
    return o;
  }
  function dotDense(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

  function init(list) {
    movies = list || [];
    vecs = new Map();
    dense = movies.length > 0 && movies.every(function (m) { return Array.isArray(m.embedding); });
    if (dense) {
      movies.forEach(function (m) { vecs.set(key(m.id), normDense(m.embedding)); });
    } else {
      var docs = movies.map(function (m) {
        var tf = new Map();
        (m.genres || []).forEach(function (g) { tf.set("g:" + g, (tf.get("g:" + g) || 0) + 3); });
        tf.set("d:" + Math.floor((m.year || 2000) / 10), 1);
        tokens(m.overview).forEach(function (w) { tf.set(w, (tf.get(w) || 0) + 1); });
        return tf;
      });
      var df = new Map();
      docs.forEach(function (tf) { tf.forEach(function (_, k) { df.set(k, (df.get(k) || 0) + 1); }); });
      var N = docs.length;
      docs.forEach(function (tf, i) {
        tf.forEach(function (v, k) { tf.set(k, v * (Math.log((N + 1) / ((df.get(k) || 0) + 1)) + 1)); });
        vecs.set(key(movies[i].id), normSparse(tf));
      });
    }
    ready = true;
  }

  function addTo(profile, v, weight) {
    var x = weight == null ? 1 : weight;
    if (dense) { for (var i = 0; i < v.length; i++) profile[i] += v[i] * x; }
    else { v.forEach(function (w, k) { profile.set(k, (profile.get(k) || 0) + w * x); }); }
  }
  function sim(a, b) { return dense ? dotDense(a, b) : dotSparse(a, b); }

  function withMatch(list) {
    var top = list.length ? Math.max(list[0].score, 1e-9) : 1;
    list.forEach(function (r) {
      // Display-only: score relative to the best pick, softened so rows don't look harsh.
      r.match = Math.max(1, Math.round(98 * Math.pow(Math.max(r.score, 0) / top, 0.5)));
    });
    return list;
  }

  var RW = { 1: -1, 2: -0.5, 3: 0.3, 4: 0.8, 5: 1.3 };       // how strongly each star rating pulls the taste profile (1-2 push away)
  function weightOf(opts, id) { var r = opts && opts.ratings && opts.ratings[id]; return r && RW[r] != null ? RW[r] : 1; }

  // ---- the trained models (numbers come from data/model_data.js, made by export_site.py) ----
  // A visitor is a new user: nothing is retrained. Their taste is computed from their picks
  // with what each model learned. Movie "ml-<n>" is row n-1 in the model.
  var knnSim = null;
  function rowOf(id) { return parseInt(String(id).slice(3), 10) - 1; }

  function solve(A, b) {                                    // Gaussian elimination, A is small and positive definite
    var n = b.length, i, j, k, f;
    for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) {
      f = A[j][i] / A[i][i];
      for (k = i; k < n; k++) A[j][k] -= f * A[i][k];
      b[j] -= f * b[i];
    }
    var x = new Array(n);
    for (i = n - 1; i >= 0; i--) {
      f = b[i];
      for (k = i + 1; k < n; k++) f -= A[i][k] * x[k];
      x[i] = f / A[i][i];
    }
    return x;
  }
  function ridge(X, y, penalty) {                           // (X'X + diag(penalty)) w = X'y
    var n = penalty.length;
    var A = penalty.map(function (p, i) { var r = new Array(n).fill(0); r[i] = p; return r; });
    var b = new Array(n).fill(0);
    X.forEach(function (x, row) {
      for (var i = 0; i < n; i++) { b[i] += x[i] * y[row]; for (var j = 0; j < n; j++) A[i][j] += x[i] * x[j]; }
    });
    return solve(A, b);
  }
  function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

  function knnClose(a, b, D) {
    if (!knnSim) knnSim = Uint8Array.from(atob(D.knn.sim), function (c) { return c.charCodeAt(0); });
    return knnSim[rowOf(a) * D.knn.n + rowOf(b)] * D.knn.scale;
  }
  function alsClose(a, b, D) {
    var x = D.mf.q[rowOf(a)], y = D.mf.q[rowOf(b)];
    return dot(x, y) / (Math.sqrt(dot(x, x) * dot(y, y)) || 1);
  }
  function trained(model, liked, disliked, opts) {
    var D = window.MODEL_DATA;
    if (!D) throw new Error("data/model_data.js is missing");

    // the visitor's ratings: stars if given, a plain pick = 5, "Not for me" = 2
    var rated = liked.map(function (id) { return { id: id, r: (opts.ratings && opts.ratings[id]) || 5 }; })
      .concat(disliked.filter(function (id) { return liked.indexOf(id) < 0; }).map(function (id) { return { id: id, r: 2 }; }));
    var pos = rated.filter(function (x) { return x.r >= 3; });

    var genres = [], gset = new Map();
    movies.forEach(function (m) {
      gset.set(key(m.id), new Set(m.genres || []));
      (m.genres || []).forEach(function (g) { if (genres.indexOf(g) < 0) genres.push(g); });
    });
    function flags(id) { var s = gset.get(id); return genres.map(function (g) { return s.has(g) ? 1 : 0; }); }

    var score, closeness;
    if (model === "hybrid") {
      // STAND-IN until the trained hybrid is ready: blends the Item-Based (ItemKNN) and Matrix Factorization (ALS)
      // models, each score put on the same scale first. Replace this block with your real hybrid.
      var parts = [trained("itemknn", liked, disliked, { k: movies.length, ratings: opts.ratings, raw: true }),
                   trained("als", liked, disliked, { k: movies.length, ratings: opts.ratings, raw: true })];
      var zs = parts.map(function (list) {
        var m = new Map(), n = list.length, mean = 0, sd = 0;
        list.forEach(function (r) { mean += r.score / n; });
        list.forEach(function (r) { sd += Math.pow(r.score - mean, 2) / n; });
        sd = Math.sqrt(sd) || 1;
        list.forEach(function (r) { m.set(key(r.id), (r.score - mean) / sd); });
        return m;
      });
      var hyb = new Map();
      zs[0].forEach(function (v, id) { if (zs[1].has(id)) hyb.set(id, (v + zs[1].get(id)) / 2); });
      score = function (id) { return hyb.has(id) ? hyb.get(id) : -9; };
      var cK = function (a, b) { return knnClose(a, b, D); };
      closeness = function (a, b) { return (cK(a, b) + alsClose(a, b, D)) / 2; };
    } else if (model === "content") {
      // ridge regression of the visitor's ratings on genres, same strength as in training
      var w = ridge(rated.map(function (x) { return flags(x.id); }), rated.map(function (x) { return x.r - D.mu; }),
        genres.map(function () { return D.cb.reg; }));
      score = function (id) { return D.mu + dot(w, flags(id)); };
      closeness = function (a, b) { var x = flags(a), y = flags(b); return dot(x, y) / (Math.sqrt(dot(x, x) * dot(y, y)) || 1); };
    } else if (model === "itemknn") {
      if (!knnSim) knnSim = Uint8Array.from(atob(D.knn.sim), function (c) { return c.charCodeAt(0); });
      closeness = function (a, b) { return knnSim[rowOf(a) * D.knn.n + rowOf(b)] * D.knn.scale; };
      // ranked by the SUM of similarity x (stars - average): the weighted average used for rating
      // prediction would give every movie the same score when all picks have the same stars
      score = function (id) {
        return rated.reduce(function (s, x) { return s + closeness(id, x.id) * (x.r - D.mu); }, 0);
      };
    } else {
      // fold-in: solve the visitor's bias and taste factors with the movie factors fixed
      var M = D.mf, nf = M.q[0].length;
      var p = ridge(rated.map(function (x) { return [1].concat(M.q[rowOf(x.id)]); }),
        rated.map(function (x) { return x.r - D.mu - M.bi[rowOf(x.id)]; }),
        [M.biasReg].concat(new Array(nf).fill(M.reg * rated.length)));
      var bu = p[0], pu = p.slice(1);
      score = function (id) { var i = rowOf(id); return D.mu + bu + M.bi[i] + dot(pu, M.q[i]); };
      closeness = function (a, b) {
        var x = M.q[rowOf(a)], y = M.q[rowOf(b)];
        return dot(x, y) / (Math.sqrt(dot(x, x) * dot(y, y)) || 1);
      };
    }

    // never recommend what was picked or hidden, and show each film once (MovieLens lists a few twice)
    var byKey = new Map(movies.map(function (m) { return [key(m.id), m]; }));
    function film(m) { return m.title + "|" + m.year; }
    var used = new Set(rated.map(function (x) { return film(byKey.get(x.id)); }));
    var out = movies.map(function (m) { return { m: m, score: score(key(m.id)) }; });
    out.sort(function (a, b) { return b.score - a.score; });   // ties keep catalog order (most rated first)
    out = out.filter(function (r) { if (used.has(film(r.m))) return false; used.add(film(r.m)); return true; });

    var low = out.length ? Math.min(0, out[out.length - 1].score) : 0;
    return withMatch(out.slice(0, opts.k || 50).map(function (r) {
      var because = null, best = 0;
      pos.forEach(function (x) { var s = closeness(key(r.m.id), x.id); if (s > best) { best = s; because = x.id; } });
      return { id: r.m.id, score: r.score - low, becauseId: because };
    }));
  }

  function local(likedIds, opts) {
    if (!ready) init(window.MOVIES_DATA || []);
    var liked = likedIds.map(key).filter(function (id) { return vecs.has(id); });
    if (!liked.length) return [];
    var disliked = ((opts && opts.disliked) || []).map(key).filter(function (id) { return vecs.has(id); });
    var likedSet = new Set(liked.concat(disliked));      // never recommend what they already picked or hid
    var pos = liked.filter(function (id) { return weightOf(opts, id) > 0; });
    if (!pos.length) pos = liked;
    if (opts && opts.model) return trained(opts.model, liked, disliked, opts);
    var out = [];   // no model given ("More like this"): match by genres and story
    var profile = dense ? new Float32Array(vecs.get(liked[0]).length) : new Map();
    liked.forEach(function (id) { addTo(profile, vecs.get(id), weightOf(opts, id)); });
    disliked.forEach(function (id) { addTo(profile, vecs.get(id), -0.5); });   // "Not for me" pushes results away
    if (dense) profile = normDense(profile); else normSparse(profile);

    movies.forEach(function (m) {
      var id = key(m.id);
      if (likedSet.has(id)) return;
      var v = vecs.get(id), best = -1, because = pos[0];
      pos.forEach(function (lid) {
        var s = sim(vecs.get(lid), v);
        if (s > best) { best = s; because = lid; }
      });
      out.push({ id: m.id, score: sim(profile, v), becauseId: because });
    });
    out.sort(function (a, b) { return b.score - a.score; });
    return withMatch(out.slice(0, (opts && opts.k) || 50));
  }

  function viaApi(likedIds, opts) {
    return fetch(CFG.apiUrl || "/api/recommend", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ liked: likedIds, disliked: (opts && opts.disliked) || [], ratings: (opts && opts.ratings) || {}, model: (opts && opts.model) || "content", k: (opts && opts.k) || 50 })
    }).then(function (r) {
      if (!r.ok) throw new Error("Recommender API returned " + r.status);
      return r.json();
    }).then(function (data) {
      var list = (data.recommendations || []).map(function (r) {
        return { id: r.id, score: r.score, becauseId: r.because_id != null ? r.because_id : r.becauseId };
      });
      return withMatch(list);
    });
  }

  window.Recommender = {
    init: init,
    recommend: function (likedIds, opts) {
      try {
        return CFG.mode === "api" ? viaApi(likedIds, opts) : Promise.resolve(local(likedIds, opts));
      } catch (e) { return Promise.reject(e); }
    }
  };
})();
