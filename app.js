/* MovieMatch UI. Talks to the model only through window.Recommender (see recommender.js). */
(function () {
  "use strict";
  var CFG = window.APP_CONFIG || {};
  var MIN = CFG.minPicks || 3, PAGE = 60, TABPAGE = 24, FALLBACK = "images/fallback.svg";
  var HIDDEN = { "Korean drama": 1, "Turkish series": 1, "Anime": 1 };   // not shown on the site
  var DATA = (window.MOVIES_DATA || []).filter(function (m) { return !HIDDEN[m.category]; });
  var byId = new Map();
  DATA.forEach(function (m) { byId.set(String(m.id), m); });

  var CAT_ORDER = ["Movie", "Series", "Animation", "Anime", "Korean drama", "Turkish series"];
  var CAT_LABEL = { "Movie": "Movies", "Animation": "Animation", "Anime": "Anime", "Series": "Series", "Korean drama": "K-dramas", "Turkish series": "Turkish series" };
  var CAT_ONE = { "Movie": "Movie", "Animation": "Animation", "Anime": "Anime", "Series": "Series", "Korean drama": "K-drama", "Turkish series": "Turkish series" };
  var CAT_ROW = { "Movie": "Movies for you", "Animation": "Animation for you", "Anime": "Anime for you", "Series": "Series for you", "Korean drama": "K-dramas for you", "Turkish series": "Turkish series for you" };

  var sel = [], hid = new Set();
  var query = "", genre = "", cat = "", shown = PAGE;
  var recs = [], recMap = new Map(), tab = "foryou", tabShown = TABPAGE;
  var view = "pick", pickY = 0, pushedR = false;
  var carT = 0, loadT = 0, rowN = 0, carI = 0;
  var NAV_IC = {
    foryou: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z"/></svg>',
    Movie: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>',
    Series: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 3l4 4 4-4"/></svg>',
    Animation: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2.5 4 2.5S16 14 16 14M9 9.5h.01M15 9.5h.01"/></svg>',
    picks: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z"/></svg>'
  };
  var LOAD_MSGS = ["Reading your taste", "Searching thousands of titles", "Looking for new releases", "Ranking your matches"];
  var sheetOpen = false, sheetPushed = false, sheetId = null, sheetFrom = null, toastT = 0, hideT = 0;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function catOf(m) { return m.category || (m.media === "tv" ? "Series" : "Movie"); }
  function hue(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  var IC = {
    check: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    x: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    prev: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
    next: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>'
  };

  /* ---------- storage (best effort) ---------- */
  function persist() { try { sessionStorage.setItem("mm", JSON.stringify({ sel: sel, hid: Array.from(hid) })); } catch (e) {} }
  function restore() {
    try {
      var s = JSON.parse(sessionStorage.getItem("mm") || "null");
      if (s) {
        sel = (s.sel || []).filter(function (k) { return byId.has(k); });
        hid = new Set((s.hid || []).filter(function (k) { return byId.has(k); }));
      }
    } catch (e) {}
  }

  /* ---------- posters ---------- */
  function fbHtml(title, year) {
    return '<div class="fb" style="--h:' + hue(String(title)) + '"><span class="fb-title">' + esc(title) + '</span>' + (year ? '<span class="fb-year">' + esc(year) + '</span>' : "") + "</div>";
  }
  function art(m, cls, extra, eager) {
    var has = !!m.poster;
    return '<div class="poster ' + (cls || "") + '" data-t="' + esc(m.title) + '" data-y="' + esc(m.year || "") + '">' +
      '<img src="' + esc(has ? m.poster : FALLBACK) + '" alt="" decoding="async"' + (eager ? "" : ' loading="lazy"') +
      ' onload="window.__pl(this)" onerror="window.__pf(this)">' + (has ? "" : fbHtml(m.title, m.year)) + (extra || "") + "</div>";
  }
  window.__pl = function (img) { img.classList.add("in"); if (img.parentNode) img.parentNode.classList.add("loaded"); };
  window.__pf = function (img) {
    var p = img.parentNode;
    if (img.dataset.fb) { window.__pl(img); return; }
    img.dataset.fb = "1";
    if (p && !p.querySelector(".fb")) p.insertAdjacentHTML("beforeend", fbHtml(p.dataset.t || "", p.dataset.y || ""));
    img.src = FALLBACK;
  };

  /* ---------- views, history ---------- */
  function onScroll() { $("top").classList.toggle("solid", view !== "results" || tab !== "foryou" || window.scrollY > 40); }
  function showView(v) {
    view = v;
    ["pick", "loading", "results", "error"].forEach(function (n) { $("view-" + n).hidden = n !== v; });
    $("bar").hidden = v !== "pick";
    $("btn-edit").hidden = v !== "results";
    $("bnav").hidden = v !== "results";
    document.body.classList.toggle("is-pick", v === "pick");
    document.body.classList.toggle("is-results", v === "results");
    if (v !== "results") clearInterval(carT);
    if (v === "pick") { syncCards(); renderBar(); }
    onScroll();
    if (typeof watch === "function" && io) watch();
  }
  function toPick() {
    showView("pick");
    window.scrollTo(0, pickY);
    if (pushedR) { pushedR = false; history.back(); }
  }
  window.addEventListener("popstate", function () {
    if (sheetOpen) { hideSheet(); return; }
    if (view !== "pick") { pushedR = false; showView("pick"); window.scrollTo(0, pickY); }
  });
  window.addEventListener("scroll", onScroll, { passive: true });

  /* ---------- pick view ---------- */
  function categories() {
    var seen = {};
    DATA.forEach(function (m) { seen[catOf(m)] = 1; });
    return CAT_ORDER.filter(function (c) { return seen[c]; });
  }
  function inCat(m) { return !cat || catOf(m) === cat; }
  function genreList() {
    var n = {};
    DATA.forEach(function (m) { if (inCat(m)) (m.genres || []).forEach(function (g) { n[g] = (n[g] || 0) + 1; }); });
    return Object.keys(n).sort(function (a, b) { return n[b] - n[a]; }).slice(0, 14);
  }
  function filtered() {
    var q = query.trim().toLowerCase();
    return DATA.filter(function (m) {
      return inCat(m) && (!genre || (m.genres || []).indexOf(genre) >= 0) && (!q || m.title.toLowerCase().indexOf(q) >= 0);
    });
  }
  function chipHtml(label, attr, val, on) {
    return '<button class="chip" type="button" ' + attr + '="' + esc(val) + '" aria-pressed="' + (on ? "true" : "false") + '">' + esc(label) + "</button>";
  }
  function renderCats() {
    var cs = categories(), el = $("cats");
    el.hidden = cs.length < 2;
    el.innerHTML = chipHtml("All", "data-c", "", !cat) + cs.map(function (c) { return chipHtml(CAT_LABEL[c], "data-c", c, cat === c); }).join("");
  }
  function renderChips() {
    $("chips").innerHTML = chipHtml("All genres", "data-g", "", !genre) + genreList().map(function (g) { return chipHtml(g, "data-g", g, genre === g); }).join("");
  }
  function cardHtml(m) {
    var k = String(m.id), on = sel.indexOf(k) >= 0;
    return '<button class="card' + (on ? " is-selected" : "") + '" type="button" data-id="' + esc(k) + '" aria-pressed="' + on +
      '" aria-label="' + esc(m.title + (m.year ? " (" + m.year + ")" : "")) + '">' + art(m, "", '<span class="check">' + IC.check + "</span>") + "</button>";
  }
  function renderGrid() {
    var list = filtered();
    $("grid").innerHTML = list.length ? list.slice(0, shown).map(cardHtml).join("") : '<p class="empty">Nothing matches. Try another word or clear the filters.</p>';
    gridMore = shown < list.length;
    watch();
  }
  /* infinite scroll: a sentinel below the list loads the next page when it nears the screen */
  var gridMore = false, io = null;
  function loadMore() {
    if (view === "pick" && gridMore) { shown += PAGE; renderGrid(); }
    else if (view === "results" && tab !== "foryou" && tabMore()) { tabShown += TABPAGE; renderTab(); }
  }
  function watch() {
    if (!("IntersectionObserver" in window)) { gridMore = false; shown = 1e9; renderGridNow(); return; }
    if (!io) io = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) loadMore(); }, { rootMargin: "900px 0px" });
    io.disconnect();
    var t = view === "pick" ? $("sentinel") : $("tab-sentinel");
    if (t) io.observe(t);
  }
  function renderGridNow() { $("grid").innerHTML = filtered().map(cardHtml).join(""); }
  function tabMore() { return recs.filter(function (r) { return catOf(r.m) === tab; }).length > tabShown; }
  function syncCards() {
    Array.prototype.forEach.call($("grid").querySelectorAll(".card"), function (c) {
      var on = sel.indexOf(c.dataset.id) >= 0;
      c.classList.toggle("is-selected", on);
      c.setAttribute("aria-pressed", on);
    });
  }
  function renderBar() {
    var n = sel.length;
    $("stack").innerHTML = sel.slice(-4).map(function (k) {
      var m = byId.get(k);
      return '<button class="mini" type="button" data-id="' + esc(k) + '" aria-label="Remove ' + esc(m.title) + '">' + art(m, "", "", true) + "</button>";
    }).join("");
    var d = "";
    for (var i = 0; i < Math.max(MIN, 3); i++) d += '<i class="' + (i < n ? "on" : "") + '"></i>';
    $("dots").innerHTML = d;
    $("bar-count").textContent = n === 0 ? "Pick " + MIN + " to start" : n < MIN ? (MIN - n) + " more to go" : n + " picked";
    $("go").disabled = n < MIN;
  }
  function toggle(k) {
    var i = sel.indexOf(k);
    if (i >= 0) sel.splice(i, 1); else { sel.push(k); hid.delete(k); }
    try { if (navigator.vibrate) navigator.vibrate(8); } catch (e) {}
    persist(); syncCards(); renderBar();
    var el = $("grid").querySelector('.card[data-id="' + k + '"]');
    if (el && i < 0) { el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop"); }
  }
  function resetPaging() { shown = PAGE; renderGrid(); }

  /* ---------- recommendations ---------- */
  function compute() {
    var liked = sel.map(function (k) { return byId.get(k).id; });
    var dis = Array.from(hid).map(function (k) { return byId.get(k).id; });
    return Recommender.recommend(liked, { k: 5000, disliked: dis }).then(function (list) {
      var seen = new Set();
      recs = []; recMap = new Map();
      (list || []).forEach(function (r) {
        var k = String(r.id), m = byId.get(k);
        if (!m || seen.has(k) || sel.indexOf(k) >= 0 || hid.has(k)) return;
        seen.add(k);
        var o = { m: m, id: k, match: r.match, because: r.becauseId != null ? String(r.becauseId) : null };
        recs.push(o); recMap.set(k, o);
      });
      if (!recs.length) throw new Error("No recommendations");
    });
  }
  function go() {
    if (sel.length < MIN) return;
    if (view === "pick") { pickY = window.scrollY; }
    if (!pushedR) { history.pushState({ v: "r" }, ""); pushedR = true; }
    showView("loading");
    window.scrollTo(0, 0);
    var t0 = Date.now(), mi = 0;
    clearInterval(loadT);
    $("load-msg").textContent = LOAD_MSGS[0];
    loadT = setInterval(function () { mi = (mi + 1) % LOAD_MSGS.length; $("load-msg").textContent = LOAD_MSGS[mi]; }, 520);
    compute().then(function () {
      return new Promise(function (res) { setTimeout(res, Math.max(0, 1900 - (Date.now() - t0))); });
    }).then(function () {
      clearInterval(loadT);
      tab = "foryou"; tabShown = TABPAGE;
      renderResults();
      showView("results");
      window.scrollTo(0, 0);
    }).catch(function () { clearInterval(loadT); showView("error"); });
  }
  function refresh() {
    var y = window.scrollY;
    compute().then(function () { renderResults(); window.scrollTo(0, y); })
      .catch(function () { toast("Couldn't update your picks. Try again."); });
  }

  /* ---------- results ---------- */
  function metaHtml(m, match) {
    return (match ? '<span class="match">' + match + "% match</span>" : "") +
      (m.year ? "<span>" + esc(m.year) + "</span>" : "") +
      "<span>" + esc(CAT_ONE[catOf(m)]) + "</span>" +
      (m.rating ? '<span class="rate">&#9733; ' + Number(m.rating).toFixed(1) + "</span>" : "");
  }
  function heroHtml(r, i) {
    var m = r.m, k = r.id;
    return '<div class="hero' + (m.backdrop ? " has-bd" : "") + '">' +
      '<div class="hero-bg"><div class="hero-blur" style="background-image:url(\'' + esc(m.poster || FALLBACK) + '\')"></div>' +
      (m.backdrop ? '<img class="hero-bd" src="' + esc(m.backdrop) + '" alt="" onload="this.classList.add(\'in\')" onerror="this.closest(\'.hero\').classList.remove(\'has-bd\');this.remove()">' : "") + "</div>" +
      art(m, "hero-poster", "", true) +
      '<div class="hero-shade"></div><div class="hero-copy"><span class="tag">' + (i === 0 ? "Best match for you" : "#" + (i + 1) + " for you") + "</span>" +
      "<h1>" + esc(m.title) + '</h1><div class="meta">' + metaHtml(m, r.match) + "</div>" +
      ((m.genres || []).length ? '<p class="genres">' + esc(m.genres.slice(0, 3).join(", ")) + "</p>" : "") +
      (m.overview ? '<p class="ov">' + esc(m.overview) + "</p>" : "") +
      '<div class="hero-actions"><button class="btn btn-light" type="button" data-open="' + esc(k) + '">More info</button>' +
      '<button class="btn btn-glass" type="button" data-act="like" data-id="' + esc(k) + '">I like this</button></div></div></div>';
  }
  function heroCarousel() {
    var n = Math.min(5, recs.length), slides = "", dots = "";
    for (var i = 0; i < n; i++) { slides += heroHtml(recs[i], i); dots += '<i class="' + (i === 0 ? "on" : "") + '"></i>'; }
    return '<div class="hero-wrap" id="hero"><div class="hero-car" id="hero-car">' + slides + '</div>' + (n > 1 ? '<div class="hero-dots" id="hero-dots">' + dots + "</div>" : "") + "</div>";
  }
  function navHtml() {
    var cs = categories().filter(function (c) { return recs.some(function (r) { return catOf(r.m) === c; }); });
    function b(key, label, ic) { return '<button class="nb" role="tab" type="button" data-tab="' + esc(key) + '" aria-selected="' + (tab === key) + '">' + (NAV_IC[ic] || NAV_IC.Movie) + "<span>" + esc(label) + "</span></button>"; }
    var h = b("foryou", "Home", "foryou");
    if (cs.length > 1) cs.forEach(function (c) { h += b(c, CAT_LABEL[c], c); });
    return h + b("picks", "My picks", "picks");
  }
  function rcard(r, o) {
    o = o || {};
    var m = r.m, badges = "";
    if (!o.num) {
      if (m.isNew) badges += '<span class="badge-new">New</span>';
      if (r.match) badges += '<span class="badge-match">' + r.match + "%</span>";
    }
    return '<button class="rcard" type="button" data-open="' + esc(r.id) + '" aria-label="' + esc(m.title) + '">' +
      (o.num ? '<span class="num" aria-hidden="true">' + o.num + "</span>" : "") +
      art(m, "", badges) + (o.num ? "" : '<span class="rtitle">' + esc(m.title) + "</span>") + "</button>";
  }
  function rowHtml(title, list, o) {
    o = o || {};
    return '<section class="row' + (o.t10 ? " t10" : "") + '" style="--i:' + (rowN++) + '"><div class="row-head"><h2>' + esc(title) + "</h2></div>" +
      '<div class="row-wrap"><button class="arrow prev" type="button" aria-label="Scroll left">' + IC.prev + '</button><div class="scroller">' +
      list.map(function (r, i) { return rcard(r, o.t10 ? { num: i + 1 } : null); }).join("") +
      '</div><button class="arrow next" type="button" aria-label="Scroll right">' + IC.next + "</button></div></section>";
  }
  function picksHtml() {
    return '<section class="row picks" style="--i:' + (rowN++) + '"><div class="row-head"><h2>Your picks</h2></div><div class="scroller">' + sel.map(function (k) {
      var m = byId.get(k);
      return '<div class="pick-chip"><button class="pick-open" type="button" data-open="' + esc(k) + '" aria-label="Details for ' + esc(m.title) + '">' + art(m) +
        '</button><button class="pick-x" type="button" data-unlike="' + esc(k) + '" aria-label="Remove ' + esc(m.title) + '">' + IC.x + "</button></div>";
    }).join("") + "</div></section>";
  }
  function renderTab() {
    var b = $("tab-body"), html = "";
    rowN = 0;
    if (tab === "picks") {
      html += '<h2 class="tab-head">My picks</h2><p class="row-sub">Tap a title for details, or the x to remove it.</p><div class="tab-grid picks-grid">' + sel.map(function (k) {
        var m = byId.get(k);
        return '<div class="pick-chip"><button class="pick-open" type="button" data-open="' + esc(k) + '" aria-label="Details for ' + esc(m.title) + '">' + art(m) +
          '</button><button class="pick-x" type="button" data-unlike="' + esc(k) + '" aria-label="Remove ' + esc(m.title) + '">' + IC.x + "</button></div>";
      }).join("") + '</div><div class="wrap picks-add"><button class="btn btn-primary" type="button" data-act="addmore">Add more titles</button></div>';
    } else if (tab === "foryou") {
      html += picksHtml();
      if (recs.length >= 5) html += rowHtml("Top 10 for you", recs.slice(0, 10), { t10: true });
      var fresh = recs.filter(function (r) { return r.m.isNew; }).slice(0, 20);
      if (fresh.length >= 3) html += rowHtml("New releases you might like", fresh);
      var cs = categories();
      if (cs.length > 1) cs.forEach(function (c) {
        var l = recs.filter(function (r) { return catOf(r.m) === c; }).slice(0, 20);
        if (l.length >= 3) html += rowHtml(CAT_ROW[c], l);
      });
      sel.slice(0, 4).forEach(function (k) {
        var l = recs.filter(function (r) { return r.because === k; }).slice(0, 16);
        if (l.length >= 4) html += rowHtml("Because you liked " + byId.get(k).title, l);
      });
    } else {
      var list = recs.filter(function (r) { return catOf(r.m) === tab; });
      html += '<h2 class="tab-head">' + esc(CAT_ROW[tab]) + '</h2><div class="tab-grid">' + list.slice(0, tabShown).map(function (r) { return rcard(r); }).join("") + "</div>";
      html += '<div id="tab-sentinel" class="sentinel" aria-hidden="true"></div>';
    }
    b.innerHTML = html;
    watch();
  }
  function ambient(img) {
    try {
      var c = document.createElement("canvas"); c.width = c.height = 8;
      var x = c.getContext("2d"); x.drawImage(img, 0, 0, 8, 8);
      var d = x.getImageData(0, 0, 8, 8).data, r = 0, g = 0, b = 0, n = 0;
      for (var i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      $("results-body").style.setProperty("--amb", "rgba(" + Math.round(r / n) + "," + Math.round(g / n) + "," + Math.round(b / n) + ",.32)");
    } catch (e) {}
  }
  function ambientFor(i) {
    var im = document.querySelectorAll("#hero-car .hero-poster img")[i];
    if (!im) return;
    if (im.complete && im.naturalWidth) ambient(im); else im.addEventListener("load", function () { ambient(im); }, { once: true });
  }
  function wireCarousel() {
    clearInterval(carT);
    var car = $("hero-car"); carI = 0;
    if (!car) return;
    var dots = $("hero-dots") ? $("hero-dots").children : [], raf = 0, n = car.children.length;
    function setI(i) {
      if (i === carI) return;
      carI = i;
      Array.prototype.forEach.call(dots, function (d, j) { d.classList.toggle("on", j === i); });
      ambientFor(i);
    }
    car.addEventListener("scroll", function () {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () { setI(Math.max(0, Math.min(n - 1, Math.round(car.scrollLeft / car.clientWidth)))); });
    }, { passive: true });
    ["touchstart", "pointerdown", "wheel"].forEach(function (ev) { car.addEventListener(ev, function () { clearInterval(carT); }, { passive: true }); });
    var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (n > 1 && !reduce) carT = setInterval(function () {
      if (view !== "results" || tab !== "foryou" || sheetOpen) return;
      car.scrollTo({ left: ((carI + 1) % n) * car.clientWidth, behavior: "smooth" });
    }, 5500);
    ambientFor(0);
  }
  function renderResults() {
    var valid = tab === "foryou" || tab === "picks" || recs.some(function (r) { return catOf(r.m) === tab; });
    if (!valid) tab = "foryou";
    $("results-body").innerHTML = (tab === "foryou" ? heroCarousel() : "") + '<div id="tab-body" class="' + (tab === "foryou" ? "" : "sub") + '"></div>';
    $("bnav").innerHTML = navHtml();
    renderTab();
    wireCarousel();
    onScroll();
  }

  /* ---------- detail sheet ---------- */
  function sheetHtml(m) {
    var k = String(m.id), liked = sel.indexOf(k) >= 0, hidd = hid.has(k), r = recMap.get(k);
    return '<div class="sheet-media"><div class="blur" style="background-image:url(\'' + esc(m.poster || FALLBACK) + '\')"></div>' +
      (m.backdrop ? '<img class="bd" src="' + esc(m.backdrop) + '" alt="" onerror="this.remove()">' : "") + art(m, "card-art", "", true) + "</div>" +
      '<div class="sheet-main"><h2>' + esc(m.title) + '</h2><div class="meta">' + metaHtml(m, r && r.match) + "</div>" +
      ((m.genres || []).length ? '<p class="genres">' + esc(m.genres.join(", ")) + "</p>" : "") +
      '<div class="sheet-actions">' +
      (liked ? '<button class="btn btn-glass on" type="button" data-act="unlike" data-id="' + esc(k) + '">' + IC.check + " In your picks</button>"
             : '<button class="btn btn-primary" type="button" data-act="like" data-id="' + esc(k) + '">I like this</button>') +
      (hidd ? '<button class="btn btn-ghost" type="button" data-act="unhide" data-id="' + esc(k) + '">Show again</button>'
            : '<button class="btn btn-ghost" type="button" data-act="hide" data-id="' + esc(k) + '">Not for me</button>') +
      "</div>" + (m.overview ? '<p class="ov">' + esc(m.overview) + "</p>" : "") +
      '<div id="similar"></div></div>';
  }
  function openSheet(k) {
    var m = byId.get(k);
    if (!m) return;
    var body = $("sheet-scroll");
    clearTimeout(hideT);
    sheetId = k;
    body.innerHTML = sheetHtml(m);
    body.scrollTop = 0;
    if (!sheetOpen) {
      sheetOpen = true;
      sheetFrom = document.activeElement;
      $("sheet-bg").hidden = false; $("sheet").hidden = false;
      void $("sheet").offsetWidth;
      $("sheet-bg").classList.add("open"); $("sheet").classList.add("open");
      document.body.style.overflow = "hidden";
      history.pushState({ v: "s" }, ""); sheetPushed = true;
      $("sheet-close").focus({ preventScroll: true });
    }
    var liked = Array.from(hid).map(function (x) { return byId.get(x).id; });
    Recommender.recommend([m.id], { k: 40, disliked: liked }).then(function (list) {
      if (sheetId !== k || !sheetOpen) return;
      var out = [];
      (list || []).forEach(function (r) {
        var key = String(r.id), mm = byId.get(key);
        if (mm && key !== k && !hid.has(key) && out.length < 9) out.push({ m: mm, id: key, match: r.match });
      });
      if (out.length) $("similar").innerHTML = "<h3>More like this</h3>" + '<div class="tab-grid">' + out.map(function (r) { return rcard(r); }).join("") + "</div>";
    }).catch(function () {});
  }
  function hideSheet() {
    sheetOpen = false; sheetPushed = false; sheetId = null;
    $("sheet-bg").classList.remove("open"); $("sheet").classList.remove("open");
    document.body.style.overflow = "";
    clearTimeout(hideT);
    hideT = setTimeout(function () { if (!sheetOpen) { $("sheet-bg").hidden = true; $("sheet").hidden = true; } }, 320);
    if (sheetFrom && sheetFrom.focus && document.contains(sheetFrom)) { try { sheetFrom.focus({ preventScroll: true }); } catch (e) {} }
  }
  function closeSheet() {
    if (!sheetOpen) return;
    if (sheetPushed) { sheetPushed = false; history.back(); } else hideSheet();
  }

  /* ---------- actions ---------- */
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.classList.remove("show"); }, 2200);
  }
  function act(a, k) {
    if (a === "like") { if (sel.indexOf(k) < 0) sel.push(k); hid.delete(k); toast("Added to your picks"); }
    else if (a === "unlike") { sel = sel.filter(function (x) { return x !== k; }); toast("Removed from your picks"); }
    else if (a === "hide") { hid.add(k); sel = sel.filter(function (x) { return x !== k; }); toast("Hidden from your list"); }
    else if (a === "unhide") { hid.delete(k); toast("Showing it again"); }
    persist();
    if (sheetOpen) closeSheet();
    if (!sel.length) { toPick(); return; }
    refresh();
  }
  function onAction(e) {
    var t = e.target.closest("[data-act],[data-open],[data-unlike],[data-tab],.arrow");
    if (!t) return;
    if (t.classList.contains("arrow")) {
      var sc = t.parentNode.querySelector(".scroller");
      sc.scrollBy({ left: (t.classList.contains("next") ? 1 : -1) * sc.clientWidth * 0.85, behavior: "smooth" });
    } else if (t.dataset.tab != null) {
      if (t.dataset.tab !== tab) { tab = t.dataset.tab; tabShown = TABPAGE; renderResults(); window.scrollTo(0, 0); }
      else window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (t.dataset.open) {
      openSheet(t.dataset.open);
    } else if (t.dataset.unlike) {
      act("unlike", t.dataset.unlike);
    } else if (t.dataset.act === "addmore") {
      toPick();
    } else if (t.dataset.act) {
      act(t.dataset.act, t.dataset.id);
    }
  }

  /* ---------- wiring ---------- */
  function init() {
    restore();
    renderCats(); renderChips(); renderGrid(); renderBar(); showView("pick");

    var timer = 0;
    $("search").addEventListener("input", function (e) {
      clearTimeout(timer);
      timer = setTimeout(function () { query = e.target.value; resetPaging(); }, 120);
    });
    $("search").addEventListener("keydown", function (e) { if (e.key === "Enter") e.target.blur(); });
    $("cats").addEventListener("click", function (e) {
      var b = e.target.closest("[data-c]"); if (!b) return;
      cat = b.dataset.c; genre = ""; shown = PAGE; renderCats(); renderChips(); renderGrid();
    });
    $("chips").addEventListener("click", function (e) {
      var b = e.target.closest("[data-g]"); if (!b) return;
      genre = b.dataset.g; shown = PAGE; renderChips(); renderGrid();
    });
    $("grid").addEventListener("click", function (e) {
      var c = e.target.closest(".card"); if (c) toggle(c.dataset.id);
    });
    $("stack").addEventListener("click", function (e) {
      var c = e.target.closest(".mini"); if (c) toggle(c.dataset.id);
    });
    $("go").addEventListener("click", go);
    $("btn-retry").addEventListener("click", go);
    $("btn-edit").addEventListener("click", toPick);
    $("btn-restart").addEventListener("click", function () {
      sel = []; hid = new Set(); persist(); pickY = 0; toPick(); window.scrollTo(0, 0);
    });
    $("results-body").addEventListener("click", onAction);
    $("bnav").addEventListener("click", onAction);
    var sh = $("sheet"), y0 = 0, dy = 0, drag = false;       // drag the sheet down to close it
    sh.addEventListener("touchstart", function (e) {
      if (window.innerWidth >= 800) return;
      if ($("sheet-scroll").scrollTop > 0 && !e.target.closest(".sheet-handle")) return;
      y0 = e.touches[0].clientY; dy = 0; drag = true;
    }, { passive: true });
    sh.addEventListener("touchmove", function (e) {
      if (!drag) return;
      dy = e.touches[0].clientY - y0;
      if (dy > 0) { sh.classList.add("drag"); sh.style.transform = "translateY(" + dy + "px)"; } else dy = 0;
    }, { passive: true });
    sh.addEventListener("touchend", function () {
      if (!drag) return;
      drag = false; sh.classList.remove("drag"); sh.style.transform = "";
      if (dy > 120) closeSheet();
      dy = 0;
    });
    $("sheet-scroll").addEventListener("click", onAction);
    $("sheet-close").addEventListener("click", closeSheet);
    $("sheet-bg").addEventListener("click", closeSheet);
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSheet(); });
  }
  init();
})();
