/*
 * Recommender adapter. The UI only ever calls:
 *
 *     Recommender.recommend(likedIds, { k, disliked, ratings }) -> Promise<[{ id, score, match, becauseId }]>
 *
 *  `opts.model` is "content" | "itemknn" | "als" (the For You page buttons). In "api" mode it is sent as `model`.
 *  In "local" mode itemknn and als are STAND-INS built from the same content vectors, so the buttons visibly change the
 *  results until your trained models are connected. Replace them with the real models behind the API.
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

  // ---- stand-ins for the trained models (local mode only) ----
  function hash(str) { var h = 2166136261; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  var FD = 10, factors = new Map(), mById = null;
  function factorOf(id) {                                   // stand-in "taste factors": genres + era squeezed into 10 numbers by a fixed random mix
    var f = factors.get(id); if (f) return f;
    if (!mById) { mById = new Map(); movies.forEach(function (m) { mById.set(key(m.id), m); }); }
    var m = mById.get(id) || {}; f = new Float32Array(FD);
    function add(name, w) { for (var d = 0; d < FD; d++) f[d] += w * (hash(name + ":" + d) & 1 ? 1 : -1); }
    (m.genres || []).forEach(function (g) { add("g" + g, 1); });
    add("e" + Math.floor((m.year || 1995) / 10), 0.6);
    factors.set(id, f = normDense(f)); return f;
  }
  function popOf(m) { return (m.rating || 6) / 10; }
  function scoreFor(model, liked, disliked, opts, m, pos) {
    var id = key(m.id), v = vecs.get(id), best = -1, because = pos[0], sc = 0;
    if (model === "itemknn") {                              // neighbourhood: sum of squared closeness to each rated movie
      liked.forEach(function (lid) {
        var s = sim(vecs.get(lid), v), w = weightOf(opts, lid);
        if (w > 0 && s > best) { best = s; because = lid; }
        sc += w * (s > 0 ? s * s : 0);
      });
      disliked.forEach(function (did) { var s = sim(vecs.get(did), v); sc -= 0.5 * (s > 0 ? s * s : 0); });
      sc = sc / Math.max(1, pos.length) + 0.04 * popOf(m);
    } else {                                                // als stand-in: dot product in a small latent space + movie bias
      var fu = new Float32Array(FD), f = factorOf(id);
      liked.forEach(function (lid) { var w = weightOf(opts, lid), g = factorOf(lid); for (var d = 0; d < FD; d++) fu[d] += g[d] * w; var s = dotDense(g, f); if (w > 0 && s > best) { best = s; because = lid; } });
      disliked.forEach(function (did) { var g = factorOf(did); for (var d = 0; d < FD; d++) fu[d] -= g[d] * 0.5; });
      sc = dotDense(normDense(fu), f) + 0.08 * popOf(m);
    }
    return { id: m.id, score: sc, becauseId: because };
  }

  function local(likedIds, opts) {
    if (!ready) init(window.MOVIES_DATA || []);
    var liked = likedIds.map(key).filter(function (id) { return vecs.has(id); });
    if (!liked.length) return [];
    var disliked = ((opts && opts.disliked) || []).map(key).filter(function (id) { return vecs.has(id); });
    var likedSet = new Set(liked.concat(disliked));      // never recommend what they already picked or hid
    var pos = liked.filter(function (id) { return weightOf(opts, id) > 0; });
    if (!pos.length) pos = liked;
    var model = (opts && opts.model) || "content", out = [];
    if (model === "itemknn" || model === "als") {
      movies.forEach(function (m) { if (!likedSet.has(key(m.id))) out.push(scoreFor(model, liked, disliked, opts, m, pos)); });
      out.sort(function (a, b) { return b.score - a.score; });
      var lo = out.length ? out[out.length - 1].score : 0;
      out.forEach(function (r) { r.score = r.score - Math.min(0, lo); });          // keep scores positive for the match %
      return withMatch(out.slice(0, (opts && opts.k) || 50));
    }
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
