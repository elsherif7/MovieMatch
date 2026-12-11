/* MovieMatch UI. Talks to the model only through window.Recommender (see recommender.js). */
(function () {
  "use strict";
  var CFG = window.APP_CONFIG || {};
  var MIN = CFG.minPicks || 5, LOVE_GOAL = 3, SW_MAX = 8, PAGE = 30, TABPAGE = 18, FALLBACK = "images/fallback.svg";
  // Not shown on the Home page rows; in "See all" lists they come last.
  var LAST = { "Star Wars": 1, "The Empire Strikes Back": 1, "Return of the Jedi": 1, "Pulp Fiction": 1, "Casablanca": 1, "The Graduate": 1,
    "Tin Cup": 1, "Sabrina": 1, "Psycho": 1, "Gone with the Wind": 1 };
  function lastOf(m) { return LAST[m.title] ? 1 : 0; }
  function demote(list) { return list.filter(function (m) { return !lastOf(m); }).concat(list.filter(lastOf)); }
  var HIDDEN = { "Korean drama": 1, "Turkish series": 1, "Anime": 1 };   // not shown on the site
  var DATA = (window.MOVIES_DATA || []).filter(function (m) { return !HIDDEN[m.category]; });
  (function () {                                          // the catalog lists a few films twice (same title and year): keep one
    var seen = {};
    DATA = DATA.filter(function (m) { var k = (m.title + "|" + (m.year || "")).toLowerCase(); if (seen[k]) return false; seen[k] = 1; return true; });
  })();
  var DATA_ALL = DATA, byId = new Map();
  DATA.forEach(function (m) { byId.set(String(m.id), m); });

  var CAT_ORDER = ["Movie", "Series", "Animation"];
  var CAT_LABEL = { "Movie": "Movies", "Series": "Series", "Animation": "Animation" };
  var CAT_ONE = { "Movie": "Movie", "Series": "Series", "Animation": "Animation" };
  var CAT_ROW = { "Movie": "Movies for you", "Series": "Series for you", "Animation": "Animation for you" };
  var BRANDS = [["Netflix", "netflix"], ["HBO", "hbo"], ["Disney", "disney"], ["Pixar", "pixar"], ["Marvel", "marvel"], ["Warner Bros.", "warner"],
    ["Universal", "universal"], ["Paramount", "paramount"], ["Apple TV+", "apple"], ["Amazon", "amazon"], ["DreamWorks", "dreamworks"],
    ["Lucasfilm", "lucasfilm"], ["BBC", "bbc"], ["Sony", "sony"], ["Columbia", "columbia"], ["20th Century", "20th century"]];

  var MODELS = CFG.models || [], model = CFG.defaultModel || "content", modelBusy = false;
  var prof = null, loved = [], nope = [], unk = [], onbStep = 0, onbDraft = {}, onbEdit = false, deck = [], deckI = 0, swBusy = false, swN = 0;   // profile + swipe answers
  var sel = [], hid = new Set(), recent = [], rate = {}, rateFor = "";   // rate: id -> 1..5 stars for every pick
  var cat = "", shown = PAGE;                            // pick screen: nav tab (cat) and how many posters are drawn
  var recs = [], recMap = new Map(), tab = "foryou", tabShown = TABPAGE;
  var view = "about", aboutTab = "home", aboutPrev = "pick", pushedA = false, profileOn = false, pickY = 0, pushedR = false, just = "";
  var sheetOpen = false, sheetPushed = false, sheetId = null, sheetFrom = null, sheetStack = [], sheetAll = false;
  var searchOpen = false, spPushed = false, sq = "", spShown = PAGE;
  var justT = 0, toastT = 0, hideT = 0, carT = 0, loadT = 0, rowN = 0, carI = 0, gridMore = false, io = null, studioCache = new Map();

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function catOf(m) { return m.category || (m.media === "tv" ? "Series" : "Movie"); }
  function hue(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  function svg(p, extra) { return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"' + (extra || "") + ">" + p + "</svg>"; }
  var IC_PLUS = svg('<path d="M12 5v14M5 12h14"/>');
  var IC = {
    check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
    prev: svg('<path d="M15 5l-7 7 7 7"/>'),
    next: svg('<path d="M9 5l7 7-7 7"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
    arrow: svg('<path d="M5 12h14M13 6l6 6-6 6"/>')
  };
  var NAV_IC = {
    foryou: svg('<path d="M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z"/>'),
    Movie: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>'),
    Series: svg('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 3l4 4 4-4"/>'),
    Animation: svg('<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2.5 4 2.5S16 14 16 14M9 9.5h.01M15 9.5h.01"/>'),
    pickmore: svg('<path d="M12 5v14M5 12h14"/>'),
    profile: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>'),
    recs: svg('<path d="M12 2l2.9 6.1L22 9.3l-5 4.9 1.2 6.8L12 17.8l-6.2 3.2 1.2-6.8L2 9.3l7.1-1.2z"/>')
  };
  var LOAD_MSGS = ["Reading your taste", "Searching thousands of titles", "Looking for new releases", "Ranking your matches"];

  /* ---------- storage (best effort) ---------- */
  function persist() {
    Object.keys(rate).forEach(function (k) { if (sel.indexOf(k) < 0) delete rate[k]; });
    try { sessionStorage.setItem("mm", JSON.stringify({ sel: sel, hid: Array.from(hid), rate: rate, model: model })); } catch (e) {}
    saveProf();
  }
  function saveProf() {
    try {
      if (prof) localStorage.setItem("mm-prof", JSON.stringify({ p: prof, loved: loved, nope: nope, unk: unk }));
      else localStorage.removeItem("mm-prof");
    } catch (e) {}
  }
  function saveRecent() { try { localStorage.setItem("mm-recent", JSON.stringify(recent)); } catch (e) {} }
  function restore() {
    try {
      var s = JSON.parse(sessionStorage.getItem("mm") || "null");
      if (s) {
        sel = (s.sel || []).filter(function (k) { return byId.has(k); });
        hid = new Set((s.hid || []).filter(function (k) { return byId.has(k); }));
        if (MODELS.some(function (m) { return m.id === s.model; })) model = s.model;
        rate = {};
        Object.keys(s.rate || {}).forEach(function (k) { var n = +s.rate[k]; if (sel.indexOf(k) >= 0 && n >= 1 && n <= 5) rate[k] = Math.round(n); });
      }
    } catch (e) {}
    try {
      var q = JSON.parse(localStorage.getItem("mm-prof") || "null");
      if (q && q.p && q.p.name) {
        prof = { name: String(q.p.name).slice(0, 24), gender: q.p.gender === "female" ? "female" : "male", age: +q.p.age || 0, genres: (q.p.genres || []).filter(function (g) { return typeof g === "string"; }) };
        var ok = function (a) { return (a || []).filter(function (k) { return byId.has(k); }); };
        loved = ok(q.loved); nope = ok(q.nope); unk = ok(q.unk);
      }
    } catch (e) {}
    try { recent = (JSON.parse(localStorage.getItem("mm-recent") || "[]") || []).filter(function (x) { return typeof x === "string"; }).slice(0, 8); } catch (e) {}
  }
  function addRecent(q) {
    q = (q || "").trim();
    if (q.length < 2) return;
    recent = [q].concat(recent.filter(function (x) { return x.toLowerCase() !== q.toLowerCase(); })).slice(0, 8);
    saveRecent();
  }

  /* ---------- posters ---------- */
  function fbHtml(title, year) {
    return '<div class="fb" style="--h:' + hue(String(title)) + '"><span class="fb-title">' + esc(title) + '</span>' + (year ? '<span class="fb-year">' + esc(year) + "</span>" : "") + "</div>";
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

  /* ---------- which screen is showing ---------- */
  function onScroll() {
    $("top").classList.toggle("solid", view !== "results" || profileOn || tab !== "foryou" || window.scrollY > 40);
  }
  function applyVis() {
    var main = view === "pick" || view === "results";
    $("view-about").hidden = view !== "about";
    $("view-onb").hidden = view !== "onb";
    $("view-swipe").hidden = view !== "swipe";
    $("btn-back").hidden = !main;
    document.body.classList.toggle("is-about", view === "about" || view === "onb" || view === "swipe");
    $("view-pick").hidden = !(view === "pick" && !profileOn);
    $("view-loading").hidden = view !== "loading";
    $("view-results").hidden = !(view === "results" && !profileOn);
    $("view-error").hidden = view !== "error";
    $("view-profile").hidden = !(profileOn && main);
    $("bar").hidden = !(view === "pick" && !profileOn);
    $("bnav").hidden = !main;
    $("btn-search").hidden = !main || profileOn;
    document.body.classList.toggle("is-pick", view === "pick" && !profileOn);
    document.documentElement.classList.toggle("snap", view === "pick" && !profileOn && !cat);
    document.body.classList.toggle("is-results", main);
    if (!(view === "results" && !profileOn)) clearInterval(carT);
  }
  function showView(v) {
    view = v; profileOn = false;
    applyVis();
    if (v === "pick") { syncCards(); renderBar(); }
    if (v === "about") renderAbout();
    if (v === "onb") renderOnb();
    if (v === "swipe") renderSwipe();
    renderNav(); onScroll(); watch();
  }
  function showProfile(on) {
    profileOn = on;
    if (on) renderProfile();
    applyVis(); renderNav(); onScroll(); watch();
    window.scrollTo(0, 0);
  }
  function toPick() {
    showView("pick");
    window.scrollTo(0, pickY);
    if (pushedR) { pushedR = false; history.back(); }
  }
  window.addEventListener("popstate", function () {
    if (!sheetOpen && !searchOpen && staleSheetEntries > 0) { staleSheetEntries--; return; }   // a leftover entry from a sheet that was closed directly
    if (sheetOpen) {
      if (!sheetAll && sheetStack.length) {          // go back to the title that was open before
        var prev = sheetStack.pop();
        openSheet(prev.id, true);
        $("sheet-scroll").scrollTop = prev.y;
      } else hideSheet();
      return;
    }
    if (searchOpen) { hideSearch(); return; }
    if (view === "onb") { pushedA = false; if (onbStep > 0) { onbStep--; renderOnb(); } else showView("about"); return; }
    if (view === "swipe") return;
    if (view === "about") { pushedA = false; showView(aboutPrev === "about" ? "pick" : aboutPrev); return; }
    if (view !== "pick") { pushedR = false; showView("pick"); window.scrollTo(0, pickY); }
  });
  window.addEventListener("scroll", onScroll, { passive: true });

  /* ---------- about: Home and How it works ---------- */
  function initSwipe() {
    var x0, y0, t0, ok = false;
    var skip = ".scroller,.hero-wrap,.row-wrap,.sp,.sheet,.sheet-bg,.tray,.wrapchips,.toast,input,textarea";
    document.addEventListener("touchstart", function (e) {
      var t = e.touches[0];
      ok = e.touches.length === 1 && !sheetOpen && !searchOpen && !e.target.closest(skip);
      x0 = t.clientX; y0 = t.clientY; t0 = Date.now();
    }, { passive: true });
    document.addEventListener("touchend", function (e) {
      if (!ok) return; ok = false;
      var t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
      if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.6 || Date.now() - t0 > 800) return;
      var next = dx < 0 ? 1 : -1;                                   // swipe left = next page
      if (view === "about") {
        var o = ["home", "how"], i = o.indexOf(aboutTab) + next;
        if (i >= 0 && i < o.length) setAbout(o[i]);
      } else if (view === "pick" || view === "results") {
        var ks = navKeys(), j = ks.indexOf(navCur()) + next;
        if (j >= 0 && j < ks.length) onNav(ks[j]);
      }
    }, { passive: true });
  }
  function openAbout(tabName) {
    if (view !== "about") {
      aboutPrev = view === "loading" || view === "error" ? "pick" : view;
      if (!pushedA) { try { history.pushState({ about: 1 }, ""); pushedA = true; } catch (e) {} }
    }
    aboutTab = tabName || "home";
    showView("about");
    window.scrollTo(0, 0);
  }
  function leaveAbout() {
    if (!prof) { startOnb(false); return; }              // first visit: ask a few questions before the movies
    var to = aboutPrev === "about" ? "pick" : aboutPrev;
    if (pushedA) { pushedA = false; history.back(); }     // popstate puts us back where we were
    else { showView(to); window.scrollTo(0, 0); }
  }
  function posterFan() {
    var want = ["The Shawshank Redemption", "The Godfather", "Terminator 2: Judgment Day", "Raiders of the Lost Ark", "Braveheart", "The Silence of the Lambs"], out = [], anim = 0;
    var SKIP = { "Star Wars": 1, "Titanic": 1, "Toy Story": 1, "Jurassic Park": 1, "Pulp Fiction": 1, "The Lion King": 1, "Forrest Gump": 1, "Back to the Future": 1 };       // not shown on the front page
    function take(m) {
      if (!m || !m.poster || SKIP[m.title] || out.indexOf(m) >= 0 || out.length >= 3) return;
      var isAnim = (m.genres || []).indexOf("Animation") >= 0;
      if (isAnim && anim >= 1) return;                                 // at most one animated film
      if (isAnim) anim++;
      out.push(m);
    }
    want.forEach(function (t) { take(DATA.filter(function (x) { return x.title === t; })[0]); });
    for (var i = 0; out.length < 3 && i < DATA.length; i++) take(DATA[i]);
    return out.map(function (m, i) { return '<div class="fan-p fan-' + i + '">' + art(m, "", "", true) + "</div>"; }).join("");
  }
  function madeBy() {
    var dept = (CFG.department || "Computer Engineering Department").split(",");
    var h = '<footer class="madeby"><div class="mb-card"><img class="mb-logo" src="images/ce-logo.png" alt="Computer Engineering" width="84" height="93"><div class="mb-info">' +
      '<h3>' + esc(dept[0].trim()) + "</h3>";
    if (dept[1]) h += '<p class="mb-uni">' + esc(dept.slice(1).join(",").trim()) + "</p>";
    var line = [CFG.course, CFG.term].filter(Boolean).join(", ");
    if (line) h += '<p class="mb-course">' + esc(line) + "</p>";
    if (CFG.team && CFG.team.length) h += '<p class="mb-lab">Made by</p><p class="mb-names">' + CFG.team.map(function (n) { return "<span>" + esc(n) + "</span>"; }).join("") + "</p>";
    if (CFG.supervisor) h += '<p class="mb-sup">Supervised by ' + esc(CFG.supervisor) + "</p>";
    h += "</div></div></footer>";
    return h;
  }
  function aboutHome() {
    return '<div class="ab-hero"><div class="fan" aria-hidden="true">' + posterFan() + "</div>" +
      '<h1 class="ab-h1">Tell us five.<br>We find the rest.</h1>' +
      '<p class="ab-lead">Rate a few movies you love. MovieMatch finds more like them, including brand-new titles that nobody has rated yet.</p>' +
      '<div class="ab-cta"><button class="btn btn-primary" type="button" data-ab-go="pick">Start rating ' + IC.arrow + '</button>' +
      '<button class="btn btn-ghost" type="button" data-ab="how">How it works</button></div></div>' +
      '<div class="wrap ab-sec"><h2 class="ab-h2">The problem with new titles</h2>' +
      '<p class="ab-p">Most recommenders learn from ratings. A film released this week has none, so it never gets suggested. That is the cold start problem, and it is why great new releases stay hidden.</p>' +
      '<div class="cold"><div class="cold-card"><span class="cold-tag">New</span><b>0 ratings</b><i>Invisible to rating-based systems</i></div>' +
      '<div class="cold-arrow">' + IC.arrow + '</div>' +
      '<div class="cold-card on"><span class="cold-tag">MovieMatch</span><b>Still found</b><i>Matched by what it is about</i></div></div></div>' +
      '<div class="wrap">' + madeBy() + "</div>";
  }
  var STEPS = [
    ["Pick", "Rate five or more movies you enjoy. Search by title, genre or studio if you want something specific.", "chips"],
    ["Describe", "Each pick becomes a fingerprint: its genres, the words in its story, its era and how well it was received.", "print"],
    ["Compare", "Your fingerprints are compared with every title in the catalogue, new releases included. Nothing needs ratings to be found.", "bars"],
    ["Rank", "The closest matches rise to the top. Titles you hide push similar ones down.", "rank"],
    ["Refine", "Like or hide results and the list updates. Each row tells you which pick it came from.", "loop"]
  ];
  function stepViz(k) {
    if (k === "chips") return '<div class="v-chips"><i></i><i></i><i></i></div>';
    if (k === "print") return '<div class="v-print"><i style="--w:86%"></i><i style="--w:54%"></i><i style="--w:72%"></i><i style="--w:38%"></i></div>';
    if (k === "bars") return '<div class="v-bars"><i style="--h:92%"></i><i style="--h:64%"></i><i style="--h:78%"></i><i style="--h:30%"></i><i style="--h:50%"></i></div>';
    if (k === "rank") return '<div class="v-rank"><b>1</b><b>2</b><b>3</b></div>';
    return '<div class="v-loop"><i></i></div>';
  }
  function aboutHow() {
    var h = '<div class="wrap ab-sec ab-first"><h1 class="ab-h1 sm">How it works</h1><p class="ab-lead">From five ratings to a list made for you, in five steps.</p><ol class="tickets">';
    STEPS.forEach(function (s, i) {
      h += '<li class="ticket" style="--d:' + (i * 90) + 'ms"><div class="t-num">' + (i + 1) + '</div><div class="t-body"><h3>' + s[0] + "</h3><p>" + s[1] + '</p></div><div class="t-viz">' + stepViz(s[2]) + "</div></li>";
    });
    h += '</ol><div class="ab-cta ab-cta-end"><button class="btn btn-primary" type="button" data-ab-go="pick">Try it ' + IC.arrow + "</button></div></div>" +
      '<div class="wrap">' + madeBy() + "</div>";
    return h;
  }
  function setAbout(name) {
    var d = ["home", "how"].indexOf(name) - ["home", "how"].indexOf(aboutTab);
    aboutTab = name; renderAbout(d); window.scrollTo(0, 0);
  }
  function moveAboutPill() {
    var box = document.querySelector(".ab-tabs"), act = box && box.querySelector('.ab-tab[aria-selected="true"]'), p = box && box.querySelector(".ab-pill");
    if (!act || !p || !act.offsetWidth) return;
    var first = !p.dataset.set;
    if (first) p.style.transition = "none";
    p.style.width = act.offsetWidth + "px";
    p.style.transform = "translateX(" + act.offsetLeft + "px)";
    if (first) { void p.offsetWidth; p.style.transition = ""; p.dataset.set = "1"; }
  }
  function renderAbout(dir) {
    Array.prototype.forEach.call(document.querySelectorAll(".ab-tab"), function (b) { b.setAttribute("aria-selected", String(b.dataset.ab === aboutTab)); });
    moveAboutPill(); requestAnimationFrame(moveAboutPill);
    $("about-body").innerHTML = '<div class="ab-pane ab-' + aboutTab + (dir ? (dir > 0 ? " from-r" : " from-l") : "") + '">' + (aboutTab === "how" ? aboutHow() : aboutHome()) + "</div>";
  }

  /* ---------- bottom navigation ---------- */
  function categories() {
    var seen = {};
    DATA.forEach(function (m) { seen[catOf(m)] = 1; });
    return CAT_ORDER.filter(function (c) { return seen[c]; });
  }
  function renderNav() {
    if (view !== "pick" && view !== "results") return;
    // Always exactly two tabs: Home and Recommendations
    var cur = view === "pick" ? "home" : "mine";
    if (profileOn) cur = "profile";
    function b(key, label, ic, badge) {
      return '<button class="nb" role="tab" type="button" data-nav="' + esc(key) + '" aria-selected="' + (cur === key) + '">' + NAV_IC[ic] +
        "<span>" + esc(label) + "</span>" + (badge ? '<i class="nb-badge">' + badge + "</i>" : "") + "</button>";
    }
    var nav = $("bnav");
    nav.innerHTML = '<i class="nb-pill" aria-hidden="true"></i>' +
      b("home", "Home", "foryou") +
      b("mine", "For You", "recs", sel.length || "") +
      b("profile", "Profile", "profile") +
      (sel.length || hid.size || prof ? '<button class="nb-reset" type="button" data-reset="1" aria-label="Start over">' + svg('<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3.5 4v4.5H8"/>') + "<span>Start over</span></button>" : "");
    navPillAt = null;
    placeNavPill(true);
  }
  var navPillAt = null;
  function placeNavPill(instant) {
    var nav = $("bnav"), act = nav.querySelector('.nb[aria-selected="true"]'), p = nav.querySelector(".nb-pill");
    if (!act || !p) { navPillAt = null; return; }
    // Use getBoundingClientRect so padding, scrolling and layout shifts don't throw the position off
    var nr = nav.getBoundingClientRect(), ar = act.getBoundingClientRect();
    if (!ar.width) { navPillAt = null; return; }
    var w = ar.width, x = ar.left - nr.left;          // same as the About pill: exactly the size of the tab
    if (!instant && navPillAt) {
      // Snap pill to its last known position first (no transition), then let CSS transition it to the new spot
      p.style.transition = "none";
      p.style.width = navPillAt.w + "px";
      p.style.transform = "translateX(" + navPillAt.x + "px)";
      void p.offsetWidth;
      p.style.transition = "";
    } else {
      // Instant: no animation at all (first render or explicit instant move)
      p.style.transition = "none";
    }
    p.style.width = w + "px";
    p.style.transform = "translateX(" + x + "px)";
    if (instant || !navPillAt) { void p.offsetWidth; p.style.transition = ""; }
    navPillAt = { x: x, w: w };
  }
  function navKeys() { return Array.prototype.map.call(document.querySelectorAll("#bnav .nb"), function (b) { return b.dataset.nav; }); }
  function navCur() { var b = document.querySelector('#bnav .nb[aria-selected="true"]'); return b ? b.dataset.nav : ""; }
  function slideIn(dir) {                      // dir > 0: new page comes in from the right, dir < 0: from the left
    var el = document.querySelector("main");
    if (!el || !dir) return;
    el.classList.remove("from-r", "from-l"); void el.offsetWidth;
    el.classList.add(dir > 0 ? "from-r" : "from-l");
  }
  function quickNav(key) {                     // move the highlight at once, before the heavy page work
    var nav = $("bnav");
    [].forEach.call(nav.querySelectorAll(".nb"), function (b) { b.setAttribute("aria-selected", String(b.dataset.nav === key)); });
    placeNavPill(false);
  }
  function onNav(key) {
    if (goBusy) return;                            // results are being prepared: ignore taps until they are ready
    var from = navCur();
    if (key !== from) quickNav(key);
    doNav(key);
  }
  function doNav(key) {
    var wasP = profileOn;
    clearTimeout(autoGoT);                         // you chose a tab yourself: drop the pending automatic jump
    if (profileOn) { profileOn = false; applyVis(); }
    if (key === "home") {
      pickY = 0;                                    // the Home tab always opens at the top, not where you were before
      window.scrollTo({ top: 0, behavior: "instant" });
      if (view === "results") { toPick(); renderNav(); return; }
      cat = ""; shown = PAGE; renderPick(); renderNav(); watch();
      return;
    }
    if (key === "profile") {
      showProfile(true);
      return;
    }
    if (key === "mine") {
      window.scrollTo({ top: 0, behavior: "instant" });
      if (view !== "results") {
        if (canRec() && pickSig() !== recSig) { go(); return; }     // you changed picks or stars: recommend again
        tab = "foryou"; tabShown = TABPAGE;
        renderResults();
        showView("results");
        return;
      }
      tab = "foryou"; tabShown = TABPAGE; renderResults(); return;
    }
  }

  /* ---------- pick screen ---------- */
  function checkHtml(k) { return rate[k] ? rate[k] + "\u2605" : IC.check; }
  function cardHtml(m) {
    var k = String(m.id), on = sel.indexOf(k) >= 0;
    return '<button class="card' + (on ? " is-selected" : "") + '" type="button" data-id="' + esc(k) + '" aria-pressed="' + on +
      '" aria-label="' + esc(m.title + (m.year ? " (" + m.year + ")" : "")) + '">' +
      art(m, "", '<span class="check' + (rate[k] ? " rated" : "") + '">' + checkHtml(k) + '</span><span class="info" data-info="' + esc(k) + '" role="button" aria-label="Details for ' + esc(m.title) + '">i</span>') + "</button>";
  }
  function browseRow(title, list, see) {
    return '<section class="row brow"><div class="row-head"><h2>' + esc(title) + "</h2>" +
      (see ? '<button class="see" type="button" data-see="' + esc(see) + '">See all</button>' : "") +
      '</div><div class="scroller">' + list.map(cardHtml).join("") + "</div></section>";
  }
  function genreList(limit) {
    var n = {};
    DATA.forEach(function (m) { (m.genres || []).forEach(function (g) { n[g] = (n[g] || 0) + 1; }); });
    var all = Object.keys(n).sort(function (a, b) { return n[b] - n[a]; });
    var LAST = ["Drama", "Romance"];                                    // always at the very end of the lists
    var rest = all.filter(function (g) { return LAST.indexOf(g) < 0; }).slice(0, limit || 14);
    return rest.concat(LAST.filter(function (g) { return n[g]; }));
  }
  var browseBuilt = false;
  function renderBrowse() {
    if (browseBuilt && $("browse").firstChild) { syncCards(); return; }   // built once, then only shown again
    var used = {}, h = "";
    var DATA = DATA_ALL.filter(function (m) { return nope.indexOf(String(m.id)) < 0; });      // titles you swiped left on never show on Home
    // each title appears in one row only; "See all" still lists everything in that group
    function take(list, n) {
      var out = [];
      for (var i = 0; i < list.length && out.length < n; i++) { var k = String(list[i].id); if (!used[k] && !lastOf(list[i])) { used[k] = 1; out.push(list[i]); } }
      return out;
    }
    function add(title, list, see, min) {
      var picked = take(list, 14);
      if (picked.length >= (min || 1)) h += browseRow(title, picked, see);
      else picked.forEach(function (m) { delete used[String(m.id)]; });
    }
    if (prof) {
      var pool = DATA.filter(function (m) { return okAge(m) && !seenSwipe(String(m.id)); }).map(function (m) { return [m, likeScore(m)]; }).sort(function (a, b) { return b[1] - a[1]; }).map(function (x) { return x[0]; });
      add("Picked for you, " + prof.name, pool, "", 6);
    }
    add("Popular right now", DATA.filter(okAge), "", 1);
    add("New releases", DATA.filter(function (m) { return m.isNew; }), "", 6);
    var cs = categories();
    if (cs.length > 1) cs.forEach(function (c) {
      add("Popular " + CAT_LABEL[c].toLowerCase(), DATA.filter(function (m) { return catOf(m) === c; }), "c:" + c, 4);
    });
    var gl = genreList(8);
    if (prof) gl = prof.genres.filter(function (g) { return genreList(30).indexOf(g) >= 0; }).concat(gl.filter(function (g) { return prof.genres.indexOf(g) < 0; }));
    gl.forEach(function (g) {
      add(glabel(g), DATA.filter(function (m) { return okAge(m) && (m.genres || []).indexOf(g) >= 0; }), "g:" + g, 6);
    });
    $("browse").innerHTML = h || '<p class="empty">No titles yet. Run the catalog builder (see README).</p>';
    browseBuilt = !!h; syncCards();
  }
  function renderPick() {
    var home = !cat;
    $("pick-intro").hidden = !home;
    var ih = document.querySelector("#pick-intro h1"); if (ih) ih.textContent = prof ? "Hi " + prof.name + ", what do you love watching?" : "What do you love watching?";
    $("cat-title").hidden = home;
    $("browse").hidden = !home; $("grid").hidden = home;
    document.documentElement.classList.toggle("snap", home && view === "pick" && !profileOn);
    if (home) { renderBrowse(); gridMore = false; }
    else {
      $("cat-title").textContent = CAT_LABEL[cat] || cat;
      var list = demote(DATA.filter(function (m) { return catOf(m) === cat; }));
      $("grid").innerHTML = list.slice(0, shown).map(cardHtml).join("");
      gridMore = shown < list.length;
    }
    watch();
  }
  function syncCards() {
    Array.prototype.forEach.call(document.querySelectorAll("#view-pick .card, #sp .card"), function (c) {
      var on = sel.indexOf(c.dataset.id) >= 0;
      c.classList.toggle("is-selected", on);
      c.setAttribute("aria-pressed", on);
      var ck = c.querySelector(".check");
      if (ck) { ck.classList.toggle("rated", !!rate[c.dataset.id]); ck.innerHTML = checkHtml(c.dataset.id); }
    });
  }
  // bottom tray: only the last 3 rated movies as small pictures, plus a count ("2 of 5 rated") so it stays small
  function slotsHtml(inSearch) {
    var n = sel.length, show = sel.slice(-3), h = "";
    for (var i = 0; i < 3; i++) {
      var k = show[i], m = k && byId.get(k);
      h += m ? '<button class="slot filled' + (!inSearch && k === just ? " just" : "") + '" type="button" ' + (inSearch ? 'data-act="unlike" ' : "") + 'data-id="' + esc(k) + '" aria-label="Remove ' + esc(m.title) + '">' + art(m, "", "", true) + "</button>"
             : '<span class="slot">' + IC.plus + "</span>";
    }
    h += n > 3 ? '<button class="slot more" type="button" data-rl="open" aria-label="See all ' + n + ' ratings">+' + (n - 3) + "</button>"
               : '<span class="slot more add" aria-hidden="true">' + IC.plus + "</span>";
    return h;
  }
  function renderBar() {
    var n = sel.length;
    $("slots").innerHTML = slotsHtml(false);
    var ready = n >= MIN, go = $("go");
    go.disabled = !ready;
    go.classList.toggle("ready", ready);
    $("go-label").textContent = ready ? "Show my matches" : n === 0 ? "Rate " + MIN + " to start" : "Rate " + (MIN - n) + " more";
    $("go-arrow").hidden = !ready;
  }
  function toggle(k) {
    var i = sel.indexOf(k);
    if (i >= 0) { sel.splice(i, 1); just = ""; } else { sel.push(k); hid.delete(k); just = k; }
    try { if (navigator.vibrate) navigator.vibrate(i >= 0 ? 6 : 12); } catch (e) {}
    persist(); syncCards(); renderBar(); renderNav();
    if (searchOpen) refreshSearchRows();
    clearTimeout(justT); justT = setTimeout(function () { just = ""; }, 500);
    if (i < 0) Array.prototype.forEach.call(document.querySelectorAll('.card[data-id="' + k + '"]'), function (el) { el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop"); });
    if (profileOn) renderProfile();
  }

  /* ---------- endless scrolling ---------- */
  function sentinel() {
    if (searchOpen) return $("sp-sentinel");
    if (profileOn) return null;
    if (view === "pick") return $("sentinel");
    if (view === "results" && tab !== "foryou") return $("tab-sentinel");
    return null;
  }
  function loadMore() {
    if (searchOpen) { if (spMore) { spShown += PAGE; renderSearch(true); } }
    else if (view === "pick" && gridMore) { shown += PAGE; renderPick(); }
    else if (view === "results" && tab !== "foryou" && tabMore()) { tabShown += TABPAGE; renderTab(); }
  }
  function watch() {
    if (!("IntersectionObserver" in window)) return;
    if (!io) io = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) loadMore(); }, { rootMargin: "900px 0px" });
    io.disconnect();
    var t = sentinel();
    if (t) io.observe(t);
  }
  function tabMore() { return recs.filter(function (r) { return catOf(r.m) === tab; }).length > tabShown; }

  /* ---------- search page ---------- */
  var spMore = false;
  function studiosOf(m) {
    var k = String(m.id), s = studioCache.get(k);
    if (s == null) { s = (m.studios || []).join(" | ").toLowerCase(); studioCache.set(k, s); }
    return s;
  }
  function nrm(t) { return String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim(); }
  function near(a, b) {                                   // one typo allowed (swap, missing or extra letter) for words of 4+ letters
    if (a.length < 4 || Math.abs(a.length - b.length) > 1) return false;
    var i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
  }
  var searchIdx = null;
  function sidx() {
    if (searchIdx) return searchIdx;
    searchIdx = DATA.map(function (m, i) {
      var t = nrm(m.title); return { m: m, i: i, t: t, tt: t.replace(/^(the|a|an) /, ""), w: t.split(" "), g: (m.genres || []).map(nrm), y: String(m.year || ""), s: nrm(studiosOf(m)), o: nrm(m.overview) };
    });
    return searchIdx;
  }
  // Netflix-style: every word you type must match (a word start, a typo of a word, a genre, a year, a studio or the story); best matches first
  function searchList(q) {
    var n = nrm(q); if (!n) return [];
    var ws = n.split(" "), exactG = null, hits = [];
    sidx().forEach(function (x) { if (x.g.indexOf(n) >= 0) exactG = n; });
    if (exactG) {                                          // "comedy": the genre list, famous classics last
      return demote(DATA.filter(function (m) { return (m.genres || []).some(function (g) { return nrm(g) === exactG; }); }));
    }
    sidx().forEach(function (x) {
      var sc = 0;
      if (x.t === n || x.tt === n) sc = 100;
      else if (x.t.indexOf(n) === 0 || x.tt.indexOf(n) === 0) sc = 90;
      else if (x.t.indexOf(" " + n) >= 0) sc = 80;
      else if (x.t.indexOf(n) >= 0) sc = 70;
      else {
        var tot = 0, ok = true;
        for (var j = 0; j < ws.length && ok; j++) {
          var w = ws[j], best = 0;
          if (x.w.some(function (t) { return t.indexOf(w) === 0; })) best = 12;
          else if (x.w.some(function (t) { return near(w, t); })) best = 8;
          else if (x.g.some(function (g) { return g.indexOf(w) === 0; }) || x.y === w) best = 6;
          else if (x.s.indexOf(w) >= 0) best = 5;
          else if (w.length > 3 && (" " + x.o + " ").indexOf(" " + w) >= 0) best = 2;
          if (!best) ok = false; else tot += best;
        }
        if (ok) sc = 10 + tot;
      }
      if (sc) hits.push([sc - (lastOf(x.m) && sc < 70 ? 5 : 0), x.i, x.m]);
    });
    hits.sort(function (a, b) { return b[0] - a[0] || a[1] - b[1]; });
    return hits.map(function (x) { return x[2]; });
  }
  function chip(label, attr, val) { return '<button class="chip" type="button" ' + attr + '="' + esc(val) + '">' + esc(label) + "</button>"; }
  function spCard(m) {
    if (view === "pick") return cardHtml(m);
    var r = recMap.get(String(m.id));
    return rcard({ m: m, id: String(m.id), match: r && r.match });
  }
  /* ---------- "all my ratings" popup (from the +N tile) ---------- */
  var rlOpen = false;
  function renderRl() {
    var el = $("rl-list"); if (!el) return;
    var h = "";
    sel.slice().reverse().forEach(function (k) {
      var m = byId.get(k); if (!m) return;
      h += '<button class="rl-row" type="button" data-rate="' + esc(k) + '" aria-label="Change rating for ' + esc(m.title) + '"><span class="rl-art">' + art(m, "", "", true) + '</span>' +
        '<span class="rl-tx"><b>' + esc(m.title) + '</b><span>' + esc(m.year || "") + '</span></span><span class="rl-st">' + (rate[k] ? rate[k] + "\u2605" : IC.check) + "</span></button>";
    });
    el.innerHTML = h || '<p class="rl-empty">No ratings yet.</p>';
    $("rl-t").textContent = "Your ratings \u00b7 " + sel.length;
  }
  function openRl() {
    var d = $("rl");
    if (!d) {
      d = document.createElement("div"); d.id = "rl"; d.className = "rl"; d.hidden = true;
      d.setAttribute("role", "dialog"); d.setAttribute("aria-modal", "true"); d.setAttribute("aria-label", "Your ratings");
      d.innerHTML = '<div class="rl-card"><div class="rl-head"><h2 id="rl-t"></h2><button class="rl-x" type="button" data-rl="close" aria-label="Close">' +
        svg('<path d="M6 6l12 12M18 6L6 18"/>') + '</button></div><div id="rl-list" class="rl-list"></div></div>';
      d.addEventListener("click", function (e) {
        var r = e.target.closest("[data-rate]");
        if (r) openRate(r.dataset.rate); else if (e.target === d || e.target.closest('[data-rl="close"]')) closeRl();
      });
      document.body.appendChild(d);
    }
    rlOpen = true; renderRl(); d.hidden = false;
    requestAnimationFrame(function () { d.classList.add("show"); });
  }
  function closeRl() {
    var d = $("rl"); if (!d) return;
    rlOpen = false; d.classList.remove("show");
    setTimeout(function () { if (!rlOpen) d.hidden = true; }, 200);
  }
  function refreshSearchRows() { if (!searchOpen) return; var sy = $("sp").scrollTop; renderSearch(true); $("sp").scrollTop = sy; }
  function renderSearchDone() {
    var d = $("sp-done"), n = sel.length, h = slotsHtml(true), ready = n >= MIN;
    d.hidden = view !== "pick";
    d.innerHTML = '<div class="tray"><div class="slots">' + h + '</div><button class="cta' + (ready ? " ready" : "") + '" type="button" data-sp="done"' + (ready ? "" : " disabled") + ">" +
      "<span>" + (ready ? "Show my matches" : n === 0 ? "Rate " + MIN + " to start" : "Rate " + (MIN - n) + " more") + "</span>" + (ready ? IC.arrow : "") + "</button></div>";
  }
  var IC_CLOCK = svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>');
  function spRow(m) {
    var k = String(m.id), on = sel.indexOf(k) >= 0, bg = (m.backdrop ? "url('" + esc(m.backdrop) + "')," : "") + "url('" + esc(m.poster || FALLBACK) + "')";
    var r = recMap.get(k);
    return '<div class="srow"><button class="srow-main" type="button" data-open="' + esc(k) + '" aria-label="Details for ' + esc(m.title) + '">' +
      '<span class="sr-th" style="background-image:' + bg + '"></span>' +
      '<span class="sr-tx"><b>' + esc(m.title) + '</b><span class="meta">' + metaHtml(m, r && r.match) + "</span>" +"</span></button>" +
      '<button class="srow-add' + (on ? " on" : "") + '" type="button" data-act="' + (on ? "unlike" : "like") + '" data-id="' + esc(k) + '" aria-label="' +
      (on ? "Remove " : "Add ") + esc(m.title) + (on ? " from" : " to") + ' your ratings">' + (on ? (rate[k] ? "<b>" + rate[k] + "\u2605</b>" : IC.check) : IC_PLUS) + "</button></div>";
  }
  function renderSearch(more) {
    var q = sq.trim(), body = $("sp-body"), h = "";
    renderSearchDone();
    if (!q) {
      if (recent.length) h += '<div class="sp-sec"><div class="sp-head"><h3>Recent searches</h3><button class="see" type="button" data-sp="clearrecent">Clear</button></div><div class="rlist">' +
        recent.map(function (r) {
          return '<div class="rrow"><button class="rrow-main" type="button" data-sq="' + esc(r) + '">' + IC_CLOCK + "<span>" + esc(r) + '</span></button>' +
            '<button class="rrow-x" type="button" data-sp="rmrecent" data-q="' + esc(r) + '" aria-label="Remove ' + esc(r) + ' from recent searches">' + IC.x + "</button></div>";
        }).join("") + "</div></div>";
      h += '<div class="sp-sec"><h3>Top searches</h3><div class="slist">' + DATA.slice(0, 10).map(spRow).join("") + "</div></div>";
      var br = BRANDS.filter(function (b) { return DATA.filter(function (m) { return studiosOf(m).indexOf(b[1]) >= 0; }).length >= 3; });
      spMore = false;
      body.innerHTML = h;
    } else {
      var list = searchList(q);
      spMore = spShown < list.length;
      if (!list.length) h = '<div class="empty"><p>Nothing matches “' + esc(q) + '”.</p><p>Check the spelling, or try a genre or a studio like Disney or HBO.</p></div>';
      else h = '<h3 class="sp-top">Movies and shows</h3><div class="slist">' + list.slice(0, spShown).map(spRow).join("") + "</div>";
      body.innerHTML = h;
    }
    if (!more) $("sp").scrollTop = 0;
    watch();
  }
  function openSearch(q, focus) {
    if (searchOpen) return;
    searchOpen = true; sq = q || ""; spShown = PAGE;
    $("search").value = sq; $("search-clear").hidden = !sq;
    $("sp").hidden = false;
    document.body.style.overflow = "hidden";
    history.pushState({ v: "sp" }, ""); spPushed = true;
    renderSearch();
    if (focus !== false) { try { $("search").focus({ preventScroll: true }); } catch (e) {} }
  }
  function hideSearch() {
    searchOpen = false; spPushed = false;
    $("sp").hidden = true;
    unlockIfIdle();
    syncCards(); renderBar(); renderNav();
    if (profileOn) renderProfile();
    watch();
    if (view === "results" && !profileOn && Object.keys(freshKeys).length && canRec() && !goBusy) {   // back on For You after rating in search: same "finding your matches" screen as from Home
      clearTimeout(autoGoT); go();
    }
    if (pendingGo) { pendingGo = false; clearTimeout(autoGoT); autoGoT = setTimeout(function () { if (view === "pick" && canRec() && !goBusy) go(); }, 500); }
  }
  function closeSearch() {
    if (!searchOpen) return;
    addRecent(sq);
    if (spPushed) {
      spPushed = false; history.back();
      setTimeout(function () { if (searchOpen) hideSearch(); unlockIfIdle(); }, 350);        // if the browser did not send "back", still close it
    } else hideSearch();
  }
  function unlockIfIdle() {                                   // safety net: never leave the page stuck unable to scroll
    if (searchOpen || sheetOpen) return;
    document.body.style.overflow = ""; document.documentElement.style.overscrollBehavior = "";
    document.body.classList.remove("sheet-open"); document.documentElement.classList.remove("sheet-open");
  }
  function setQuery(q) {
    sq = q; spShown = PAGE;
    $("search").value = q; $("search-clear").hidden = !q;
    renderSearch();
  }


  /* ---------- getting to know you: name, gender, age, favourite types ---------- */
  var GENRE_LABEL = { "Children's": "Kids", "Film-Noir": "Film noir", "Sci-Fi": "Sci-fi" };
  function glabel(g) { return GENRE_LABEL[g] || g; }
  function startOnb(edit) {
    onbEdit = !!edit; onbStep = 0;
    onbDraft = prof ? { name: prof.name, gender: prof.gender, age: prof.age ? String(prof.age) : "", genres: prof.genres.slice() } : { name: "", gender: "", age: "", genres: [] };
    if (!onbDraft.genres) onbDraft.genres = [];
    if (edit) { profileOn = false; view = "pick"; }
    showView("onb"); window.scrollTo(0, 0);
  }
  var ONB_N = 4, GMIN = 3;
  var ONB_GENRES = ["Action", "Adventure", "Animation", "Comedy", "Crime", "Drama", "Horror", "Children's", "Mystery", "Romance", "Sci-Fi", "Thriller"];
  var GENRE_EMOJI = { "Action": "💥", "Adventure": "🧭", "Animation": "🎨", "Children's": "🧸", "Comedy": "😂", "Crime": "🕵️", "Documentary": "🎥", "Drama": "🎭", "Fantasy": "🧙", "Film-Noir": "🎩",
    "Horror": "👻", "Musical": "🎵", "Mystery": "🔍", "Romance": "💘", "Sci-Fi": "🚀", "Thriller": "😱", "War": "⚔️", "Western": "🤠" };
  var GENRE_HINT = { "Action": "fight explosions chase", "Adventure": "quest journey", "Animation": "cartoon", "Children's": "family kids", "Comedy": "funny laugh", "Crime": "gangster heist police",
    "Documentary": "real true story", "Drama": "emotional serious", "Fantasy": "magic wizard", "Film-Noir": "classic detective black white", "Horror": "scary fear", "Musical": "songs singing",
    "Mystery": "whodunit clue", "Romance": "love couple", "Sci-Fi": "science fiction space future alien", "Thriller": "suspense tense", "War": "soldier battle", "Western": "cowboy" };
  function onbFilter(v) {
    v = (v || "").trim().toLowerCase(); var n = 0;
    Array.prototype.forEach.call(document.querySelectorAll(".onb-tile"), function (t) { var ok = !v || t.dataset.q.indexOf(v) >= 0; t.hidden = !ok; if (ok) n++; });
    var none = document.querySelector(".onb-none"); if (none) none.hidden = n > 0;
  }
  function onbValid() {
    var d = onbDraft;
    if (onbStep === 0) return (d.name || "").trim().length >= 1;
    if (onbStep === 1) return d.gender === "male" || d.gender === "female";
    if (onbStep === 2) { var a = +d.age; return a >= 5 && a <= 99 && a === Math.floor(a); }
    return d.genres.length >= GMIN;
  }
  function renderOnb() {
    var d = onbDraft, h = '<div class="onb-top"><button class="onb-back" type="button" data-onb="back" aria-label="Back">' + IC.prev + '</button><div class="onb-dots" aria-label="Step ' + (onbStep + 1) + " of " + ONB_N + '">';
    for (var i = 0; i < ONB_N; i++) h += "<i" + (i < onbStep ? ' class="done"' : i === onbStep ? ' class="on"' : "") + "></i>";
    h += "</div></div>";
    if (onbStep === 0) h += '<h1 class="onb-q">What should we call you?</h1><p class="onb-s">We use your name to make this page yours.</p>' +
      '<input class="onb-in" data-f="name" type="text" maxlength="24" autocomplete="given-name" placeholder="Your name" value="' + esc(d.name || "") + '">';
    else if (onbStep === 1) h += '<h1 class="onb-q">Nice to meet you, ' + esc((d.name || "").trim()) + '.</h1><p class="onb-s">Are you male or female?</p>' +
      '<div class="onb-opts"><button class="onb-opt' + (d.gender === "male" ? " on" : "") + '" type="button" data-gender="male">Male</button>' +
      '<button class="onb-opt' + (d.gender === "female" ? " on" : "") + '" type="button" data-gender="female">Female</button></div>';
    else if (onbStep === 2) h += '<h1 class="onb-q">How old are you?</h1><p class="onb-s">It helps us skip films that are not right for your age.</p>' +
      '<input class="onb-in" data-f="age" type="text" inputmode="numeric" maxlength="2" autocomplete="off" pattern="[0-9]*" placeholder="Your age" value="' + esc(d.age || "") + '">';
    else h += '<h1 class="onb-q">What kind of movies do you love?</h1><p class="onb-s" id="onb-cnt"></p>' +
      '<div class="onb-chips">' + ONB_GENRES.filter(function (g) { return genreList(30).indexOf(g) >= 0; }).map(function (g) { var on = d.genres.indexOf(g) >= 0;
        return '<button class="onb-chip' + (on ? " on" : "") + '" type="button" data-genre="' + esc(g) + '" aria-pressed="' + on + '">' + esc(glabel(g)) + "</button>"; }).join("") + "</div>";
    h += '<button class="btn btn-primary onb-next" type="button" data-onb="next"' + (onbValid() ? "" : " disabled") + ">" +
      (onbStep === ONB_N - 1 ? (onbEdit ? "Save" : "Show me movies") : "Continue") + " " + IC.arrow + "</button>";
    $("onb-body").innerHTML = h;
    $("onb-body").setAttribute("data-step", String(onbStep));
    onbCheck();
    if (onbStep === 0 || onbStep === 2) { var inp = $("onb-body").querySelector("input"); if (inp && window.innerWidth >= 700) inp.focus(); }
  }
  function onbCheck() {
    var b = $("onb-body").querySelector(".onb-next"); if (b) b.disabled = !onbValid();
    var c = $("onb-cnt");
    if (c) { var n = onbDraft.genres.length; c.textContent = n >= GMIN ? n + " chosen. You can add more." : "Choose at least " + GMIN + " (" + n + " of " + GMIN + ")"; }
  }
  function onbNext() {
    if (!onbValid()) return;
    if (onbStep < ONB_N - 1) { onbStep++; renderOnb(); window.scrollTo(0, 0); return; }
    var wasNew = !prof;
    prof = { name: onbDraft.name.trim().slice(0, 24), gender: onbDraft.gender, age: Math.round(+onbDraft.age), genres: onbDraft.genres.slice() };
    browseBuilt = false; saveProf();
    if (onbEdit) { onbEdit = false; renderPick(); showView("pick"); showProfile(true); toast("Profile saved"); return; }
    startSwipe();
  }
  function onOnbClick(e) {
    var t = e.target.closest("[data-onb],[data-gender],[data-genre]");
    if (!t) return;
    if (t.dataset.gender) { onbDraft.gender = t.dataset.gender; renderOnb(); return; }
    if (t.dataset.genre) {
      var g = t.dataset.genre, i = onbDraft.genres.indexOf(g);
      if (i >= 0) onbDraft.genres.splice(i, 1); else onbDraft.genres.push(g);
      t.classList.toggle("on", i < 0); t.setAttribute("aria-pressed", String(i < 0)); onbCheck(); return;
    }
    if (t.dataset.onb === "next") onbNext();
    else if (t.dataset.onb === "back") {
      if (onbStep > 0) { onbStep--; renderOnb(); }
      else if (onbEdit) { onbEdit = false; showView("pick"); showProfile(true); }
      else showView("about");
    }
  }

  /* ---------- swipe deck: right = love it, left = not for me, middle = I don't know it ---------- */
  var KIDS_OUT = { "Horror": 1, "Crime": 1, "Film-Noir": 1, "War": 1, "Thriller": 1 };
  function okAge(m) {
    if (!prof || !prof.age) return true;
    var g = m.genres || [];
    if (prof.age < 13) return !g.some(function (x) { return KIDS_OUT[x]; });
    if (prof.age < 17) return g.indexOf("Horror") < 0 && g.indexOf("Film-Noir") < 0;
    return true;
  }
  function likeScore(m) {
    var g = m.genres || [], sc = (m.rating || 6) / 4;
    if (prof) {
      g.forEach(function (x) { if (prof.genres.indexOf(x) >= 0) sc += 3; });
      if (prof.age && prof.age < 13 && (g.indexOf("Animation") >= 0 || g.indexOf("Children's") >= 0)) sc += 2;
    }
    loved.forEach(function (k) {                                  // closeness to titles already loved
      var l = byId.get(k); if (!l) return;
      (l.genres || []).forEach(function (x) { if (g.indexOf(x) >= 0) sc += 0.8; });
    });
    nope.forEach(function (k) {
      var l = byId.get(k); if (!l) return;
      (l.genres || []).forEach(function (x) { if (g.indexOf(x) >= 0 && (prof ? prof.genres.indexOf(x) < 0 : true)) sc -= 0.4; });
    });
    return sc;
  }
  function seenSwipe(k) { return loved.indexOf(k) >= 0 || nope.indexOf(k) >= 0 || unk.indexOf(k) >= 0; }
  function buildDeck(n) {
    var inDeck = {}; deck.forEach(function (m) { inDeck[String(m.id)] = 1; });
    var pool = DATA.filter(function (m) { var k = String(m.id); return !inDeck[k] && !seenSwipe(k) && okAge(m) && catOf(m) !== "Series"; })
      .map(function (m) { return [m, likeScore(m) + Math.random() * 2.5]; })
      .sort(function (a, b) { return b[1] - a[1]; });
    return pool.slice(0, n).map(function (x) { return x[0]; });
  }
  function startSwipe() {
    deck = buildDeck(24); deckI = 0; swBusy = false; swN = 0;
    if (!deck.length) { finishSwipe(true); return; }
    showView("swipe"); window.scrollTo(0, 0);
  }
  function swCardHtml(m, pos) {
    var gs = (m.genres || []).slice(0, 3).map(function (g) { return "<span>" + esc(glabel(g)) + "</span>"; }).join("");
    return '<div class="sw-card pos' + pos + '" data-id="' + esc(m.id) + '"><div class="sw-edge love"></div><div class="sw-edge nope"></div><div class="sw-edge unk"><span>I don\'t know it</span></div>' +
      art(m, "sw-poster", "", true) +
      '<div class="sw-info"><div class="sw-top"><h2>' + esc(m.title) + '</h2>' + (m.rating ? '<b class="sw-rt">&#9733; ' + Number(m.rating).toFixed(1) + "</b>" : "") + "</div>" +
      '<p class="sw-meta">' + esc(m.year || "") + (gs ? '<i class="sw-g">' + gs + "</i>" : "") + "</p>" +
      (m.overview ? '<p class="sw-ov">' + esc(m.overview) + "</p>" : "") + "</div></div>";
  }
  function renderSwipe() {
    if (deckI >= deck.length) { deck = deck.concat(buildDeck(16)); }
    if (deckI >= deck.length) { finishSwipe(false); return; }
    var slots = "";
    for (var i = 0; i < LOVE_GOAL; i++) {
      var lm = loved[i] && byId.get(loved[i]);
      slots += '<span class="sw-slot' + (lm ? " on" : "") + '">' + (lm ? art(lm, "", "", true) : String(i + 1)) + "</span>";
    }
    var cards = "";
    for (var p = Math.min(2, deck.length - deckI - 1); p >= 0; p--) cards += swCardHtml(deck[deckI + p], p);
    $("swipe-body").innerHTML =
      '<div class="sw-head"><h1>' + (swN ? "Keep going, " : "Hi ") + esc(prof ? prof.name : "") + "</h1>" +
      '<p>Find ' + LOVE_GOAL + ' movies you love. Swipe right to keep it, left to skip, down if you don\'t know it.</p>' +
      '<div class="sw-slots" aria-label="' + loved.length + " of " + LOVE_GOAL + ' loved">' + slots + '</div><p class="sw-seen">Movie ' + (swN + 1) + " of up to " + SW_MAX + "</p></div>" +
      '<div class="sw-stack" id="sw-stack">' + cards + "</div>" +
      '<div class="sw-bar' + (swN ? "" : " first") + '"><button class="l" type="button" data-sw="nope"><span class="ar">&#8249;</span>Skip</button>' +
      '<button class="u" type="button" data-sw="unk"><span class="ar">&#8964;</span>I don\'t know it</button><button class="r" type="button" data-sw="love">Love it<span class="ar">&#8250;</span></button></div>';
    if (!swN) { var c0 = document.querySelector("#sw-stack .sw-card.pos0"); if (c0) c0.classList.add("nudge"); }    // the first card wiggles once to show it can be swiped
  }
  function swipeAct(kind) {
    if (swBusy) return;
    var m = deck[deckI]; if (!m) return;
    var el = document.querySelector("#sw-stack .sw-card.pos0");
    swBusy = true;
    if (el) { el.classList.add("out", kind); el.style.transform = ""; }
    setTimeout(function () {
      var k = String(m.id);
      if (kind === "love") loved.push(k); else if (kind === "nope") nope.push(k); else unk.push(k);
      deckI++; swN++; swBusy = false; saveProf();
      if (loved.length >= LOVE_GOAL || swN >= SW_MAX) { finishSwipe(false); return; }     // 3 loved is enough; 8 seen is the most
      if (view === "swipe") renderSwipe();
    }, 260);
  }
  function finishSwipe(quiet) {
    browseBuilt = false; cat = ""; shown = PAGE; pickY = 0; saveProf();
    showView("pick"); renderPick(); window.scrollTo(0, 0);
    if (!quiet) { toast("Thanks, " + prof.name + ". Here is your For You page."); go(); }       // open For You first; Home is one tap away
  }
  function onSwipeClick(e) {
    var t = e.target.closest("[data-sw]"); if (!t) return;
    if (t.dataset.sw === "skip") finishSwipe(false); else swipeAct(t.dataset.sw);
  }
  function initDrag() {
    var el = null, nx = null, x0 = 0, y0 = 0, dx = 0, dyRaw = 0, id = -1, t0 = 0;
    var host = $("view-swipe");
    host.addEventListener("pointerdown", function (e) {
      var c = e.target.closest(".sw-card.pos0"); if (!c || swBusy) return;
      c.classList.remove("nudge"); el = c; nx = document.querySelector("#sw-stack .sw-card.pos1"); x0 = e.clientX; y0 = e.clientY; dx = 0; id = e.pointerId; t0 = Date.now();
      try { c.setPointerCapture(id); } catch (x) {}
      c.classList.add("drag"); if (nx) nx.classList.add("drag");
    });
    host.addEventListener("pointermove", function (e) {
      if (!el || e.pointerId !== id) return;
      dx = e.clientX - x0; dyRaw = e.clientY - y0;
      var down = dyRaw > 0 && dyRaw > Math.abs(dx);               // dragging mostly downward = "I don't know it"
      var dy = down ? dyRaw : dyRaw * 0.35, q = Math.min(1, Math.max(Math.abs(dx), down ? dyRaw : 0) / 140);
      el.style.transform = "translate(" + (down ? dx * 0.4 : dx) + "px," + dy + "px) rotate(" + (down ? 0 : dx / 16) + "deg)";
      el.style.setProperty("--p", down ? 0 : Math.max(-1, Math.min(1, dx / 110)));
      el.style.setProperty("--d", down ? Math.min(1, dyRaw / 110) : 0);
      if (nx) { nx.style.transform = "scale(" + (0.95 + 0.05 * q) + ") translateY(" + (14 - 14 * q) + "px)"; nx.style.filter = "brightness(" + (0.7 + 0.3 * q) + ")"; }
    });
    function end(e) {
      if (!el || e.pointerId !== id) return;
      var c = el, n2 = nx; el = null; nx = null; c.classList.remove("drag"); if (n2) { n2.classList.remove("drag"); n2.style.transform = ""; n2.style.filter = ""; }
      var v = Math.abs(dx) / Math.max(1, Date.now() - t0), vy = dyRaw / Math.max(1, Date.now() - t0);          // a quick flick counts too
      if (dyRaw > Math.abs(dx) && (dyRaw > 90 || (dyRaw > 30 && vy > 0.5))) { c.style.removeProperty("--p"); c.style.removeProperty("--d"); swipeAct("unk"); }
      else if (Math.abs(dx) > 90 || (Math.abs(dx) > 30 && v > 0.5)) { c.style.removeProperty("--p"); c.style.removeProperty("--d"); swipeAct(dx > 0 ? "love" : "nope"); }
      else { c.style.transform = ""; c.style.setProperty("--p", 0); c.style.setProperty("--d", 0); }
    }
    document.addEventListener("keydown", function (e) {            // arrow keys work too on a computer
      if (view !== "swipe" || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      swipeAct(e.key === "ArrowRight" ? "love" : "nope");
    });
    host.addEventListener("pointerup", end);
    host.addEventListener("pointercancel", end);
  }

  /* ---------- recommendations ---------- */
  var recSig = "";                              // what the current recommendations were computed from
  // For You and Profile open as soon as the swipe step is done (even if every swipe was "no"); more ratings then sharpen both
  var UNLOCK = MIN;                                          // ratings needed before match % and the other models are trustworthy
  function cold() { return sel.length < UNLOCK; }
  function effModel() { return cold() ? (MODELS[0] ? MODELS[0].id : "content") : model; }
  function canRec() { return sel.length >= MIN || !!(prof && (loved.length + nope.length) > 0); }
  function pickSig() {
    return sel.map(function (k) { return k + ":" + (rate[k] || 0); }).join(",") + "|" + Array.from(hid).sort().join(",") + "|" + loved.join(",") + "|" + nope.join(",") + "|" + effModel();
  }
  function compute() {
    var sigNow = pickSig();
    // titles loved or passed on in the swipe step count too (loved = 4 stars, passed = disliked)
    var lk = loved.filter(function (k) { return sel.indexOf(k) < 0; });
    var seedIds = sel.concat(lk);
    var seeded = [];
    if (!seedIds.length && prof) {                    // nothing loved or rated yet: start from the movies that best fit the profile
      seeded = DATA.filter(function (m) { return okAge(m) && nope.indexOf(String(m.id)) < 0; }).map(function (m) { return [m, likeScore(m)]; })
        .sort(function (a, b) { return b[1] - a[1]; }).slice(0, 3).map(function (x) { return String(x[0].id); });
      seedIds = seeded;
    }
    var liked = seedIds.map(function (k) { return byId.get(k).id; });
    var dis = Array.from(hid).concat(nope.filter(function (k) { return sel.indexOf(k) < 0 && !hid.has(k); })).map(function (k) { return byId.get(k).id; });
    var ratings = {};
    sel.forEach(function (k) { if (rate[k]) ratings[byId.get(k).id] = rate[k]; });
    lk.forEach(function (k) { ratings[byId.get(k).id] = 4; });
    seeded.forEach(function (k) { ratings[byId.get(k).id] = 3; });
    return Recommender.recommend(liked, { k: 5000, disliked: dis, ratings: ratings, model: effModel() }).then(function (list) {
      var seen = new Set();
      recs = []; recMap = new Map();
      (list || []).forEach(function (r) {
        var k = String(r.id), m = byId.get(k);
        if (!m || seen.has(k) || sel.indexOf(k) >= 0 || hid.has(k) || loved.indexOf(k) >= 0 || nope.indexOf(k) >= 0) return;
        seen.add(k);
        var o = { m: m, id: k, match: cold() ? -1 : r.match, because: r.becauseId != null ? String(r.becauseId) : null };
        recs.push(o); recMap.set(k, o);
      });
      if (!recs.length) throw new Error("No recommendations");
      recSig = sigNow;
    });
  }
  var autoGoT = 0, goBusy = false;               // goBusy: one recommendation run at a time (fast taps used to start two)
  function go() {
    clearTimeout(autoGoT); pendingGo = false; if (view !== "results") freshKeys = {};
    if (!canRec() || goBusy) return;
    goBusy = true;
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
      clearInterval(loadT); goBusy = false;
      tab = "foryou"; tabShown = TABPAGE;
      renderResults();
      showView("results");
      window.scrollTo(0, 0);
    }).catch(function () { clearInterval(loadT); goBusy = false; showView("error"); });
  }
  function refresh() {
    var y = window.scrollY;
    return compute().then(function () { renderResults(); if (!profileOn) window.scrollTo(0, topAfter ? 0 : y); topAfter = false; })
      .catch(function () { toast("Couldn't update your picks. Try again."); });
  }

  /* ---------- results ---------- */
  function metaHtml(m, match) {
    return (match === -1 ? '<span class="match soft">Based on your types</span>' : match ? '<span class="match">' + match + "% match</span>" : "") +
      (m.year ? "<span>" + esc(m.year) + "</span>" : "") +
      "<span>" + esc(CAT_ONE[catOf(m)] || "Title") + "</span>" +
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
      '<div class="hero-actions">' + (true ? '<button class="btn btn-primary hero-tr" type="button" data-hero-trailer="' + esc(k) + '">' + svg('<path d="M8 5.5v13l11-6.5z"/>') + " Trailer</button>" : "") + '<button class="btn btn-light" type="button" data-open="' + esc(k) + '">More info</button>' +
      '<button class="btn btn-glass" type="button" data-act="like" data-id="' + esc(k) + '">I like this</button></div></div></div>';
  }
  function heroCarousel() {
    var n = Math.min(5, recs.length), slides = "", dots = "";
    for (var i = 0; i < n; i++) { slides += heroHtml(recs[i], i); dots += '<i class="' + (i === 0 ? "on" : "") + '"></i>'; }
    return '<div class="hero-wrap" id="hero"><div class="hero-car" id="hero-car">' + slides + '</div>' + (n > 1 ? '<div class="hero-dots" id="hero-dots">' + dots + "</div>" : "") + "</div>";
  }
  function rcard(r, o) {
    o = o || {};
    var m = r.m, badges = "";
    if (!o.num && m.isNew) badges += '<span class="badge-new">New</span>';
    if (r.match > 0) badges += '<span class="badge-match">' + r.match + "%</span>";
    if (o.num) {
      // Netflix-style: giant number to the left, poster overlaps it from the right
      return '<button class="rcard t10-card" type="button" data-open="' + esc(r.id) + '" aria-label="' + esc(m.title) + '">' +
        '<span class="num" aria-hidden="true">' + o.num + "</span>" +
        art(m, "", badges) +
        '<span class="rtitle">' + esc(m.title) + "</span></button>";
    }
    return '<button class="rcard" type="button" data-open="' + esc(r.id) + '" aria-label="' + esc(m.title) + '">' +
      art(m, "", badges) + '<span class="rtitle">' + esc(m.title) + "</span></button>";
  }
  var freshKeys = {}, topAfter = false, pendingGo = false;      // movies rated from search while on For You; "scroll up after the next refresh"; "go to For You when search closes"
  function rowHtml(title, list, o) {
    o = o || {};
    return '<section class="row' + (o.t10 ? " t10" : "") + (o.fresh ? " fresh" : "") + '" style="--i:' + (rowN++) + '"><div class="row-head"><h2>' + (o.fresh ? '<span class="new-chip">New</span>' : "") + esc(title) + "</h2></div>" +
      '<div class="row-wrap"><button class="arrow prev" type="button" aria-label="Scroll left">' + IC.prev + '</button><div class="scroller">' +
      list.map(function (r, i) { return rcard(r, o.t10 ? { num: i + 1 } : null); }).join("") +
      '</div><button class="arrow next" type="button" aria-label="Scroll right">' + IC.next + "</button></div></section>";
  }
  function picksHtml() {
    return '<section class="row picks" style="--i:' + (rowN++) + '"><div class="row-head"><h2>Your ratings</h2><button class="see edit-picks" type="button" data-pf="edit">' + svg('<path d="M4 20h4l10.5-10.5a2.1 2.1 0 00-3-3L5 17v3z"/>') + ' Edit ratings</button></div><div class="scroller">' + sel.map(function (k) {
      var m = byId.get(k);
      return '<div class="pick-chip"><button class="pick-open" type="button" data-open="' + esc(k) + '" aria-label="Details for ' + esc(m.title) + '">' + art(m) +
        '</button>' + (rate[k] ? '<span class="pick-rate" aria-label="Your rating: ' + rate[k] + ' stars">' + rate[k] + "\u2605</span>" : "") + '<button class="pick-x" type="button" data-unlike="' + esc(k) + '" aria-label="Remove ' + esc(m.title) + '">' + IC.x + "</button></div>";
    }).join("") + '<button class="pick-add" type="button" data-pf="edit" aria-label="Add more picks">' + IC_PLUS + "<span>Add more</span></button></div></section>";
  }
  function renderTab() {
    var b = $("tab-body"), html = "";
    rowN = 0;

    // Not enough picks yet — show a prompt instead of recommendations
    if (!canRec()) {
      var need = MIN - sel.length;
      b.innerHTML = '<div class="recs-empty">' +
        '<div class="recs-empty-icon">' + NAV_IC.recs + "</div>" +
        "<h2>Rate " + (sel.length === 0 ? "at least " + MIN : need + " more") + " movie" + (need === 1 ? "" : "s") + " to get recommendations</h2>" +
        '<p>Tap movies on the Home screen that you enjoy. We\'ll find more like them.</p>' +
        '<button class="btn btn-primary" type="button" data-nav="home">Go pick movies</button>' +
        "</div>";
      watch();
      return;
    }

    if (tab === "foryou") {
      if (recs.length >= 5) html += rowHtml("Top 10 for you", recs.slice(0, 10), { t10: true });
      if (sel.length) html += picksHtml();
      var fresh = recs.filter(function (r) { return r.m.isNew; }).slice(0, 20);
      if (fresh.length >= 3) html += rowHtml("New releases you might like", fresh);
      sel.filter(function (k) { return (rate[k] || 5) >= 3; }).slice(-5).reverse().forEach(function (k) {     // a row for each of your 5 newest movies rated 3+ stars (newest first)
        var g0 = byId.get(k).genres || [];
        var l = recs.filter(function (r) { return r.because === k; }).slice(0, 16);
        if (l.length < 16) {                                      // fill with the closest others by genre, so every pick gets a row
          var have = {}; l.forEach(function (r) { have[r.id] = 1; });
          var more = recs.filter(function (r) { return !have[r.id]; }).map(function (r) {
            return [r, (r.m.genres || []).filter(function (g) { return g0.indexOf(g) >= 0; }).length]; })
            .filter(function (x) { return x[1] > 0; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 16 - l.length).map(function (x) { return x[0]; });
          l = l.concat(more);
        }
        if (l.length >= 3) html += rowHtml("Because you liked " + byId.get(k).title, l, { fresh: !!freshKeys[k] });
      });
    } else {
      var list = recs.filter(function (r) { return catOf(r.m) === tab; });
      html += '<h2 class="tab-head">' + esc(CAT_ROW[tab] || tab) + '</h2><div class="tab-grid">' + list.slice(0, tabShown).map(function (r) { return rcard(r); }).join("") + "</div>";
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
      if (view !== "results" || profileOn || tab !== "foryou" || sheetOpen || searchOpen) return;
      car.scrollTo({ left: ((carI + 1) % n) * car.clientWidth, behavior: "smooth" });
    }, 5500);
    ambientFor(0);
  }
  var NUDGE_AT = MIN, IC_LOCK = svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>');
  function rateNudge() {                                  // gentle push to rate more: the more you rate, the better For You and Profile get
    var n = sel.length; if (n >= NUDGE_AT) return "";
    var dots = ""; for (var i = 0; i < NUDGE_AT; i++) dots += "<i" + (i < n ? ' class="on"' : "") + "></i>";
    return '<section class="nudge wrap"><div class="nudge-in"><div class="nudge-t"><b>' + (n ? "Nice start. Rate " + (NUDGE_AT - n) + " more" : "Rate a few movies") + '</b>' +
      "<span>These are first guesses. Every movie you rate makes For You and your Profile more accurate.</span>" +
      '<div class="nudge-d" aria-label="' + n + " of " + NUDGE_AT + ' rated">' + dots + "</div></div>" +
      '<button class="btn btn-primary" type="button" data-nav="home">Rate more movies ' + IC.arrow + "</button></div></section>";
  }
  function modelBar() {
    if (MODELS.length < 2) return "";
    var lock = cold(), cur = MODELS.filter(function (m) { return m.id === effModel(); })[0] || MODELS[0];
    return '<section class="mdl wrap" aria-label="Recommendation model"><div class="mdl-top"><span class="mdl-t">Model</span>' +
      '<div class="mdl-tabs" role="tablist">' + MODELS.map(function (m, i) {
        var locked = lock && i > 0;
        return '<button class="mdl-b' + (locked ? " locked" : "") + '" type="button" role="tab" data-model="' + esc(m.id) + '" aria-selected="' + (m.id === cur.id) + '"' + (locked ? ' aria-disabled="true"' : "") + ">" + (locked ? IC_LOCK : "") + esc(m.label) + "</button>";
      }).join("") + '</div></div><p class="mdl-d"><b>' + esc(cur.name) + ".</b> " + esc(cur.about) + "</p>" +
      (lock ? '<p class="mdl-n">Rate ' + (UNLOCK - sel.length) + " more movie" + (UNLOCK - sel.length === 1 ? "" : "s") + " to unlock the other models. With so few ratings they have too little to work with.</p>"
        : "") + "</section>";
  }
  function chooseModel(id) {
    var idx = MODELS.findIndex(function (m) { return m.id === id; });
    if (cold() && idx > 0) { toast("Rate " + (UNLOCK - sel.length) + " more movie" + (UNLOCK - sel.length === 1 ? "" : "s") + " to unlock this model"); return; }
    if (id === effModel() || modelBusy || goBusy) return;
    model = id; modelBusy = true; persist();
    var rb = $("results-body"); rb.classList.add("busy");
    var y = window.scrollY, t0 = Date.now();
    compute().then(function () { return new Promise(function (r) { setTimeout(r, Math.max(0, 600 - (Date.now() - t0))); }); })
      .then(function () { tab = "foryou"; tabShown = TABPAGE; renderResults(); window.scrollTo(0, y); toast(MODELS.filter(function (m) { return m.id === id; })[0].name); })
      .catch(function () { toast("Couldn't switch model. Try again."); })
      .then(function () { modelBusy = false; rb.classList.remove("busy"); });
  }
  function renderResults() {
    if (tab !== "foryou" && !recs.some(function (r) { return catOf(r.m) === tab; })) tab = "foryou";
    var showHero = tab === "foryou" && canRec() && recs.length > 0;
    $("results-body").innerHTML = (showHero ? heroCarousel() : "") + (tab === "foryou" && canRec() ? rateNudge() + modelBar() : "") + '<div id="tab-body" class="' + (tab === "foryou" ? "" : "sub") + '"></div>';
    renderNav();
    renderTab();
    if (showHero) wireCarousel();
    onScroll();
  }

  /* ---------- profile ---------- */
  var lastPct = {};                                         // personality numbers shown last time, so the chart glides to the new ones
  function prevTraits(traits) { return traits.map(function (t) { return { label: t.label, pct: lastPct[t.label] || 0 }; }); }
  function tweenPersona(traits) {
    var from = {}, to = {}, t0 = null, body = $("profile-body");
    traits.forEach(function (t) { from[t.label] = lastPct[t.label] || 0; to[t.label] = t.pct; });
    function frame(ts) {
      if (t0 == null) t0 = ts;
      var k = Math.min(1, (ts - t0) / 700), e = 1 - Math.pow(1 - k, 3), cur = traits.map(function (t) { return { label: t.label, pct: Math.round(from[t.label] + (to[t.label] - from[t.label]) * e) }; });
      var old = body.querySelector(".radar"); if (!old) return;
      var tmp = document.createElement("div"); tmp.innerHTML = radarSvg(cur);
      old.querySelector(".rv").setAttribute("points", tmp.querySelector(".rv").getAttribute("points"));
      cur.forEach(function (c) { var g = body.querySelector('.gbar[data-t="' + c.label + '"]'); if (g) { g.querySelector("i").style.setProperty("--w", c.pct + "%"); g.querySelector("em").textContent = c.pct + "%"; } });
      if (k < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    traits.forEach(function (t) { lastPct[t.label] = t.pct; });
  }
  function radarSvg(traits) {
    var ord = ["Adventurous", "Emotional", "Analytical", "Playful", "Edgy"], v = {}, c = 110, R = 78, pts = [], grid = "", lab = "";
    traits.forEach(function (t) { v[t.label] = t.pct; });
    ord.forEach(function (l, i) {
      var a = -Math.PI / 2 + i * 2 * Math.PI / 5, r = R * (v[l] || 0) / 100;
      pts.push((c + Math.cos(a) * r).toFixed(1) + "," + (c + Math.sin(a) * r).toFixed(1));
      grid += '<line x1="' + c + '" y1="' + c + '" x2="' + (c + Math.cos(a) * R).toFixed(1) + '" y2="' + (c + Math.sin(a) * R).toFixed(1) + '"/>';
      lab += '<text x="' + (c + Math.cos(a) * (R + 14)).toFixed(1) + '" y="' + (c + Math.sin(a) * (R + 14) + 4).toFixed(1) + '" text-anchor="' + (Math.abs(Math.cos(a)) < .2 ? "middle" : Math.cos(a) > 0 ? "start" : "end") + '">' + l + "</text>";
    });
    var rings = [.33, .66, 1].map(function (f) {
      return '<polygon points="' + ord.map(function (l, i) { var a = -Math.PI / 2 + i * 2 * Math.PI / 5; return (c + Math.cos(a) * R * f).toFixed(1) + "," + (c + Math.sin(a) * R * f).toFixed(1); }).join(" ") + '"/>';
    }).join("");
    return '<svg class="radar" viewBox="-30 0 280 220" role="img" aria-label="Personality chart"><g class="rg">' + rings + grid + '</g><polygon class="rv" points="' + pts.join(" ") + '"/><g class="rl">' + lab + "</g></svg>";
  }
  function renderProfile() {
    var n = sel.length, nh = hid.size, h = "";
    var nm = prof ? prof.name : "You", ini = (nm.trim().charAt(0) || "?").toUpperCase();
    h += '<div class="pf-head"><div class="avatar pf-ini">' + esc(ini) + '</div><div><h1>' + esc(nm) + '</h1><p>' +
      (prof ? (prof.age ? prof.age + " years old" : "") + (prof.age ? " · " : "") + (prof.gender === "female" ? "Female" : "Male") : n + (n === 1 ? " rating" : " ratings")) + "</p></div></div>";
    if (prof) {
      h += '<section class="pf-sec"><div class="sp-head"><h2>Your favourite types</h2><button class="see" type="button" data-pf="editprof">Edit</button></div><div class="pf-types">' +
        (prof.genres.length ? prof.genres.map(function (g) { return '<span class="pf-type">' + esc(glabel(g)) + "</span>"; }).join("") : '<span class="pf-note">None chosen</span>') + "</div></section>";
    }
    var src = sel.map(function (k) { var m = byId.get(k); return { id: k, genres: m.genres, stars: rate[k], year: m.year, rating: m.rating }; });
    loved.filter(function (k) { return sel.indexOf(k) < 0; }).forEach(function (k) { var m = byId.get(k); if (m) src.push({ id: k, genres: m.genres, stars: 4, w: 0.5, year: m.year, rating: m.rating }); });
    if (src.length < MIN && prof) prof.genres.forEach(function (g) { src.push({ id: "", genres: [g], stars: 3, w: 0.4 }); });   // too few ratings so far: lean on the favourite types
    var P = canRec() && src.length && window.Persona ? Persona.analyze(src) : null;
    if (P) {
      var sg = P.signature && byId.get(P.signature);
      h += '<section class="pf-sec pf-persona"><h2>Your movie personality</h2><div class="pp-card"><div class="pp-glow" aria-hidden="true"></div>' +
        '<span class="pp-tag">' + esc(P.tagline) + '</span><h3>' + esc(P.title) + '</h3><p class="pp-about">' + esc(P.about) + "</p>" +
        '<div class="pp-chart">' + radarSvg(prevTraits(P.traits)) + '<div class="pp-traits">' + P.traits.map(function (t) { return '<div class="gbar" data-t="' + esc(t.label) + '"><span>' + esc(t.label) + '</span><i style="--w:' + (lastPct[t.label] || 0) + '%"></i><em>' + (lastPct[t.label] || 0) + "%</em></div>"; }).join("") + "</div></div>" +
        '<div class="pp-stats">' + P.stats.map(function (x) { return '<div class="pp-stat"><small>' + esc(x.k) + "</small><b>" + esc(x.v) + "</b><span>" + esc(x.d) + "</span></div>"; }).join("") + "</div>" +
        '<div class="pp-char"><b>Your character</b><p>' + esc(P.character) + "</p></div>" +
        '<div class="pp-two"><div class="pp-box"><b>Your strengths</b><ul>' + P.strengths.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + '</ul></div>' +
        '<div class="pp-box"><b>Your perfect movie night</b><p>' + esc(P.night) + '</p></div></div>' +
        (sg ? '<div class="pp-sig"><div class="pp-sig-p">' + art(sg, "", "", false) + '</div><div><small>Your signature movie</small><b>' + esc(sg.title) + '</b><span>' + esc(sg.year || "") + " · " + (rate[String(sg.id)] || 5) + "\u2605 from you</span></div></div>" : "") +
        '<p class="pp-match">You get on best with <b>' + esc(P.match) + "</b>.</p>" +
        '<p class="pf-note">' + (n >= MIN ? "Just for fun. Built from the genres, years and star ratings of the movies you rated." : "A first guess from your favourite types and swipes. Rate more movies on Home and it gets sharper.") + '</p></div></section>';
    } else {
      h += '<section class="pf-sec pf-persona"><h2>Your movie personality</h2><div class="pp-card pp-lock"><h3>Rate ' + (MIN - n) + (n ? " more" : "") + ' to unlock it</h3><p>Choose ' + MIN + ' movies on Home and we show your type, strengths, character and more.</p></div></section>';
    }
    if (n) {
      var cnt = {};
      sel.forEach(function (k) { (byId.get(k).genres || []).forEach(function (g) { cnt[g] = (cnt[g] || 0) + 1; }); });
      var top = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; }).slice(0, 5), mx = top.length ? cnt[top[0]] : 1;
      if (top.length) h += '<section class="pf-sec"><h2>You like</h2>' + top.map(function (g) {
        return '<div class="gbar"><span>' + esc(g) + '</span><i style="--w:' + Math.round(cnt[g] / mx * 100) + '%"></i></div>';
      }).join("") + "</section>";
      h += '<section class="pf-sec"><h2>Your ratings</h2><div class="tab-grid picks-grid">' + sel.map(function (k) {
        var m = byId.get(k);
        return '<div class="pick-chip"><button class="pick-open" type="button" data-open="' + esc(k) + '" aria-label="Details for ' + esc(m.title) + '">' + art(m) +
          '</button>' + (rate[k] ? '<span class="pick-rate">' + rate[k] + "\u2605</span>" : "") + '<button class="pick-x" type="button" data-unlike="' + esc(k) + '" aria-label="Remove ' + esc(m.title) + '">' + IC.x + "</button></div>";
      }).join("") + "</div>";
      if (view === "pick") h += '<div class="pf-cta"><button class="cta' + (n >= MIN ? " ready" : "") + '" type="button" data-pf="go"' + (n >= MIN ? "" : " disabled") + ">" +
        (n >= MIN ? "Show my matches" + IC.arrow : "Rate " + (MIN - n) + " more") + "</button></div>";
      h += "</section>";
    } else {
      h += '<section class="pf-sec"><p class="pf-empty">Nothing picked yet. Choose a few titles you love on Home and your taste shows up here.</p><div class="pf-cta"><button class="cta ready" type="button" data-nav="home">Browse titles</button></div></section>';
    }
    if (nh) h += '<section class="pf-sec"><h2>Hidden for you</h2>' + Array.from(hid).map(function (k) {
      var m = byId.get(k);
      return '<div class="pf-row"><div class="pf-thumb">' + art(m, "", "", false) + '</div><span>' + esc(m.title) + '</span><button class="see" type="button" data-unhide="' + esc(k) + '">Show again</button></div>';
    }).join("") + "</section>";
    if (recent.length) h += '<section class="pf-sec"><div class="sp-head"><h2>Recent searches</h2><button class="see" type="button" data-pf="clearrecent">Clear</button></div><div class="wrapchips">' +
      recent.map(function (r) { return chip(r, "data-sq", r); }).join("") + "</div></section>";
    $("profile-body").innerHTML = h;
    if (P) tweenPersona(P.traits);
  }

  /* ---------- detail sheet ---------- */
  function sheetHtml(m) {
    var k = String(m.id), liked = sel.indexOf(k) >= 0, hidd = hid.has(k), r = recMap.get(k), st = (m.studios || []).slice(0, 3).join(", ");
    return '<div class="sheet-media' + (m.backdrop ? "" : " nobd") + '"><div class="blur" style="background-image:url(\'' + esc(m.poster || FALLBACK) + '\')"></div>' +
      (m.backdrop ? '<img class="bd" src="' + esc(m.backdrop) + '" alt="" onerror="var p=this.parentNode;if(p)p.classList.add(\'nobd\');this.remove()">' : "") + art(m, "card-art", "", true) +
      (true ? '<button class="tr-play" type="button" data-trailer="' + esc(k) + '" aria-label="Play a short trailer of ' + esc(m.title) + '">' + svg('<path d="M8 5.5v13l11-6.5z"/>') + "<span>Trailer</span></button>" : "") + "</div>" +
      '<div class="sheet-main"><h2>' + esc(m.title) + '</h2><div class="meta">' + metaHtml(m, r && r.match) + "</div>" +
      ((m.genres || []).length ? '<p class="genres">' + esc(m.genres.join(", ")) + "</p>" : "") +
      '<div class="sheet-actions">' +
      (liked ? '<button class="btn btn-glass on" type="button" data-rate="' + esc(k) + '">' + IC.check + (rate[k] ? " Your rating: " + rate[k] + "\u2605" : " In your ratings") + "</button>"
             : '<button class="btn btn-primary" type="button" data-rate="' + esc(k) + '">Rate and add</button>') +
      (hidd ? '<button class="btn btn-ghost" type="button" data-act="unhide" data-id="' + esc(k) + '">Show again</button>'
            : view === "pick" ? "" : '<button class="btn btn-ghost" type="button" data-act="hide" data-id="' + esc(k) + '">Not for me</button>') +
      "</div>" + (m.overview ? '<p class="ov">' + esc(m.overview) + "</p>" : "") +
      (st ? '<p class="studio">' + esc(st) + "</p>" : "") +
      '<div id="similar"></div></div>';
  }
  function playTrailer(k) {
    var m = byId.get(k), box = document.querySelector("#sheet-scroll .sheet-media");
    if (!m) return;
    if (!m.trailer) { window.open("https://www.youtube.com/results?search_query=" + encodeURIComponent(m.title + " " + (m.year || "") + " official trailer"), "_blank", "noopener"); return; }
    if (!box) return;
    var s = Math.max(0, +CFG.trailerStart || 0), len = Math.max(5, +CFG.trailerSeconds || 20);
    var src = "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(m.trailer) + "?autoplay=1&playsinline=1&rel=0&modestbranding=1&start=" + s + "&end=" + (s + len);
    box.classList.add("playing");
    box.innerHTML = '<iframe class="tr-frame" src="' + src + '" title="Trailer: ' + esc(m.title) + '" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>';
    if (location.protocol === "file:" && !document.querySelector("#sheet-scroll .tr-note")) box.insertAdjacentHTML("afterend", '<p class="tr-note">If you see error 153: YouTube will not play inside a page opened from a folder. Double-click open-site.bat (or use your GitHub Pages link) and the trailer plays here.</p>');
    if (!document.querySelector("#sheet-scroll .tr-yt")) box.insertAdjacentHTML("afterend", '<a class="tr-yt" href="https://www.youtube.com/watch?v=' + encodeURIComponent(m.trailer) + '" target="_blank" rel="noopener">Watch the full trailer on YouTube</a>');
  }
  function openSheet(k, fromBack) {
    var m = byId.get(k);
    if (!m) return;
    var body = $("sheet-scroll");
    clearTimeout(hideT);
    if (sheetOpen && !fromBack && sheetId && sheetId !== k) {   // opened from "More like this": remember where we were
      sheetStack.push({ id: sheetId, y: body.scrollTop });
      history.pushState({ v: "s" }, "");
    }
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
      document.documentElement.style.overscrollBehavior = "none";
      document.body.classList.add("sheet-open");
      document.documentElement.classList.add("sheet-open");
      history.pushState({ v: "s" }, ""); sheetPushed = true; sheetStack = [];
      $("sheet-close").focus({ preventScroll: true });
    }
    var dis = Array.from(hid).map(function (x) { return byId.get(x).id; });
    Recommender.recommend([m.id], { k: 40, disliked: dis }).then(function (list) {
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
    sheetOpen = false; sheetPushed = false; sheetId = null; sheetStack = []; sheetAll = false;
    var tf = document.querySelector("#sheet-scroll .tr-frame");
    if (tf) { tf.src = "about:blank"; tf.remove(); }          // removing the player stops the video and its sound
    $("sheet-bg").classList.remove("open"); $("sheet").classList.remove("open");
    if (!searchOpen) { document.body.style.overflow = ""; document.documentElement.style.overscrollBehavior = ""; document.body.classList.remove("sheet-open"); document.documentElement.classList.remove("sheet-open"); }
    clearTimeout(hideT);
    hideT = setTimeout(function () { if (!sheetOpen) { $("sheet-bg").hidden = true; $("sheet").hidden = true; } }, 320);
    if (sheetFrom && sheetFrom.focus && document.contains(sheetFrom)) { try { sheetFrom.focus({ preventScroll: true }); } catch (e) {} }
  }
  // The sheet is closed through the browser history (so the Back button closes it too). But a YouTube player inside the sheet
  // adds its own history entries, and then history.back() only steps the player back, never fires popstate and the X does nothing.
  // So: ask the history first, and if the sheet is still open a moment later, close it directly.
  var staleSheetEntries = 0;
  function backOrClose(n, then) {
    var id0 = sheetId, len0 = sheetStack.length;
    history.go(-n);
    setTimeout(function () {
      if (!sheetOpen || sheetId !== id0 || sheetStack.length !== len0) return;   // popstate already handled it
      staleSheetEntries += n; sheetPushed = false;
      if (then) then(); else hideSheet();
    }, 350);
  }
  function closeSheet() {                      // the X button: one step back (previous title, or close)
    if (!sheetOpen) return;
    if (sheetStack.length) {
      backOrClose(1, function () { var prev = sheetStack.pop(); openSheet(prev.id, true); $("sheet-scroll").scrollTop = prev.y; });
      return;
    }
    if (sheetPushed) { sheetPushed = false; backOrClose(1); } else hideSheet();
  }
  function closeSheetAll() {                   // tap outside, swipe down, or after liking: close everything
    if (!sheetOpen) return;
    if (sheetStack.length) { sheetAll = true; var n = sheetStack.length + 1; sheetPushed = false; backOrClose(n, function () { sheetStack = []; hideSheet(); }); return; }
    closeSheet();
  }

  /* ---------- star rating: tap a movie, pick 1-5 stars, it goes into your picks ---------- */
  var RATE_LABEL = ["", "Not for me", "It was OK", "Good", "Really good", "Loved it"];
  var STAR = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.8l6-.8z"/></svg>';
  function openRate(k) {
    var m = byId.get(k);
    if (!m) return;
    rateFor = k;
    var cur = rate[k] || 0, inBag = sel.indexOf(k) >= 0, st = "";
    for (var i = 1; i <= 5; i++) st += '<button class="star' + (i <= cur ? " on" : "") + '" type="button" data-star="' + i + '" aria-label="' + i + (i === 1 ? " star" : " stars") + '">' + STAR + "</button>";
    $("rate-box").innerHTML = '<div class="rate-top"><div class="rate-art">' + art(m, "", "", true) + '</div><div class="rate-ti"><b>' + esc(m.title) + "</b><span>" +
      esc([m.year, (m.genres || []).slice(0, 2).join(", ")].filter(Boolean).join(" \u00b7 ")) + "</span></div></div>" +
      '<p class="rate-q">How would you rate it?</p><div class="stars" role="group" aria-label="Rating">' + st + "</div>" +
      '<p class="rate-lab">' + (cur ? RATE_LABEL[cur] : "Tap a star to rate it") + "</p>" +
      (inBag ? '<button class="btn btn-ghost rate-rm" type="button" data-rm="1">Remove my rating</button>' : "");
    $("rate").hidden = false;
    requestAnimationFrame(function () { $("rate").classList.add("show"); });
  }
  function closeRate() {
    var r = $("rate");
    r.classList.remove("show");
    setTimeout(function () { if (!r.classList.contains("show")) r.hidden = true; }, 200);
  }
  function chooseRate(n) {
    var k = rateFor;
    if (!k || !byId.has(k)) return closeRate();
    closeRate();
    var had = sel.indexOf(k) >= 0;
    rate[k] = n;
    try { if (navigator.vibrate) navigator.vibrate(10); } catch (e) {}
    if (!had) {
      if (view === "pick") toggle(k); else act("like", k);       // adds it to your picks (and saves the rating)
    } else {
      persist();
      if (view === "pick") { syncCards(); if (profileOn) renderProfile(); if (searchOpen) refreshSearchRows(); }
      else { if (searchOpen) refreshSearchRows(); refresh().then(function () { if (profileOn) renderProfile(); }); }
    }
    if (rlOpen) renderRl();
    var last = !had && view === "pick" && sel.length === MIN;       // the last of the picks: go to the results
    toast(RATE_LABEL[n] + " \u00b7 " + n + "\u2605" + (had ? " (updated)" : last ? " \u00b7 finding your matches\u2026" : " \u00b7 rated"));
    if (last) {
      if (searchOpen) { pendingGo = true; closeSearch(); }
      clearTimeout(autoGoT); autoGoT = setTimeout(go, 900);       // long enough to read the message
    }
  }
  /* ---------- "Start over?" confirmation (our own popup, not the browser's) ---------- */
  var dlgFrom = null;
  function openDlg() {
    var d = $("dlg");
    dlgFrom = document.activeElement;
    d.hidden = false;
    requestAnimationFrame(function () { d.classList.add("show"); var c = d.querySelector('[data-dlg="no"]'); if (c) c.focus({ preventScroll: true }); });
  }
  function closeDlg() {
    var d = $("dlg");
    d.classList.remove("show");
    setTimeout(function () { if (!d.classList.contains("show")) d.hidden = true; }, 200);
    if (dlgFrom && dlgFrom.focus && document.contains(dlgFrom)) { try { dlgFrom.focus({ preventScroll: true }); } catch (e) {} }
  }
  // Start over with a visible "restart": the screen covers, everything resets behind it, then it uncovers a fresh Home
  var fxBusy = false;
  function startOverFx() {
    if (fxBusy) return;
    fxBusy = true;
    clearTimeout(autoGoT);
    var f = $("rfx");
    f.hidden = false;
    requestAnimationFrame(function () { f.classList.add("show"); });
    setTimeout(function () { restart(); window.scrollTo(0, 0); }, 500);          // reset while the screen is covered
    setTimeout(function () {
      f.classList.remove("show");
      setTimeout(function () { f.hidden = true; fxBusy = false; toast("Fresh start. Tell us about you again."); }, 300);
    }, 1250);
  }
  function removeRated() {
    var k = rateFor;
    closeRate();
    if (k && sel.indexOf(k) >= 0) { if (view === "pick") toggle(k); else act("unlike", k); }
  }

  /* ---------- actions ---------- */
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.classList.remove("show"); }, 2200);
  }
  function act(a, k) {
    if (a === "like") { if (sel.indexOf(k) < 0) { sel.push(k); just = k; if (view !== "pick") freshKeys[k] = 1; } hid.delete(k); toast("Added to your ratings"); }
    else if (a === "unlike") { sel = sel.filter(function (x) { return x !== k; }); toast("Removed from your ratings"); }
    else if (a === "hide") { hid.add(k); sel = sel.filter(function (x) { return x !== k; }); toast("Hidden from your list"); }
    else if (a === "unhide") { hid.delete(k); toast("Showing it again"); }
    persist();
    if (rlOpen) { if (sel.length > 3) renderRl(); else closeRl(); }
    if (sheetOpen) closeSheetAll();
    if (view !== "pick" && searchOpen) refreshSearchRows();      // rating from search while on For You / Home: update the rows now
    if (view === "pick") { syncCards(); renderBar(); renderNav(); if (profileOn) renderProfile(); if (searchOpen) { var sy = $("sp").scrollTop; renderSearch(true); $("sp").scrollTop = sy; } return; }
    // On results screen: if no picks left go home, otherwise re-render (may show empty state if < MIN)
    if (!canRec()) { recs = []; recMap = new Map(); toPick(); return; }
    if (!canRec()) {
      // Not enough picks — clear recs and show empty state without leaving results
      recs = []; recMap = new Map();
      renderResults();
      return;
    }
    refresh().then(function () { if (profileOn) renderProfile(); });
  }
  function restart() {
    sel = []; hid = new Set(); rate = {}; prof = null; loved = []; nope = []; unk = []; persist();
    pickY = 0; cat = ""; shown = PAGE; just = "";
    recs = []; recMap = new Map(); recSig = ""; browseBuilt = false; onbEdit = false; model = CFG.defaultModel || "content";
    if (pushedR) { pushedR = false; staleSheetEntries++; }
    profileOn = false; aboutTab = "home"; aboutPrev = "pick";
    showView("about"); renderPick(); window.scrollTo(0, 0);
  }
  function onAction(e) {
    var inf = e.target.closest(".info");
    if (inf) { e.stopPropagation(); openSheet(inf.dataset.info); return; }
    var mb = e.target.closest("[data-model]");
    if (mb) { chooseModel(mb.dataset.model); return; }
    var rlb = e.target.closest("[data-rl]");
    if (rlb && rlb.dataset.rl === "open") { openRl(); return; }
    var t = e.target.closest("[data-act],[data-reset],[data-rate],[data-trailer],[data-hero-trailer],[data-open],[data-unlike],[data-unhide],[data-nav],[data-sq],[data-pf],[data-sp],[data-see],.arrow,.card");
    if (!t) return;
    if (t.dataset.heroTrailer) {
      var hk = t.dataset.heroTrailer, hm = byId.get(hk); if (hm && hm.trailer) openSheet(hk); playTrailer(hk);
    } else if (t.dataset.trailer) {
      playTrailer(t.dataset.trailer);
    } else if (t.classList.contains("arrow")) {
      var sc = t.parentNode.querySelector(".scroller");
      sc.scrollBy({ left: (t.classList.contains("next") ? 1 : -1) * sc.clientWidth * 0.85, behavior: "smooth" });
    } else if (t.dataset.nav) {
      onNav(t.dataset.nav);
    } else if (t.dataset.sq != null) {
      if (searchOpen) setQuery(t.dataset.sq); else openSearch(t.dataset.sq, false);
    } else if (t.dataset.see) {
      var p = t.dataset.see.split(":");
      if (p[0] === "c") onNav(p[1]); else openSearch(p[1], false);
    } else if (t.dataset.sp === "done") {
      closeSearch();
    } else if (t.dataset.sp === "rmrecent") {
      recent = recent.filter(function (x) { return x !== t.dataset.q; }); saveRecent(); renderSearch(true);
    } else if (t.dataset.sp === "clearrecent" || t.dataset.pf === "clearrecent") {
      recent = []; saveRecent(); if (searchOpen) renderSearch(); if (profileOn) renderProfile();
    } else if (t.dataset.pf === "edit") {
      toPick();
    } else if (t.dataset.pf === "go") {
      go();
    } else if (t.dataset.pf === "restart") {
      openDlg();
    } else if (t.dataset.pf === "editprof") {
      startOnb(true);
    } else if (t.dataset.unhide) {
      act("unhide", t.dataset.unhide);
    } else if (t.dataset.open) {
      if (searchOpen) addRecent(sq);
      openSheet(t.dataset.open);
    } else if (t.dataset.unlike) {
      act("unlike", t.dataset.unlike);
    } else if (t.dataset.reset) {
      openDlg();
    } else if (t.dataset.rate) {
      openRate(t.dataset.rate);
    } else if (t.dataset.act) {
      if (t.dataset.act === "like") openRate(t.dataset.id); else act(t.dataset.act, t.dataset.id);
    } else if (t.classList.contains("card")) {
      openRate(t.dataset.id);
    }
  }

  /* ---------- wiring ---------- */
  function init() {
    restore();
    renderPick(); renderBar();
    if (sel.length) { view = "pick"; showView("pick"); } else { view = "about"; showView("about"); }

    $("view-about").addEventListener("click", function (e) {
      var g = e.target.closest("[data-ab-go]"), t = e.target.closest("[data-ab]");
      if (g) { leaveAbout(); return; }
      if (t && t.dataset.ab !== aboutTab) setAbout(t.dataset.ab);
      else if (t) window.scrollTo({ top: 0, behavior: "smooth" });
    });
    (function () {                               // pause hover effects while the page is scrolling
      var t = null, root = document.documentElement;
      window.addEventListener("scroll", function () {
        if (!root.classList.contains("scrolling")) root.classList.add("scrolling");
        clearTimeout(t); t = setTimeout(function () { root.classList.remove("scrolling"); }, 140);
      }, { passive: true });
    })();
    initSwipe();
    window.addEventListener("resize", function () { placeNavPill(true); moveAboutPill(); });
    $("btn-back").addEventListener("click", function () {
      if (view === "results") { if (profileOn) { profileOn = false; applyVis(); } toPick(); renderNav(); }   // results: back to the Home page to pick more
      else openAbout("home");
    });
    $("btn-brand").addEventListener("click", function () { if (view !== "about") openAbout("home"); else { aboutTab = "home"; renderAbout(); window.scrollTo({ top: 0, behavior: "smooth" }); } });
    ["view-pick", "results-body", "bnav", "sheet-scroll", "profile-body", "sp"].forEach(function (id) { $(id).addEventListener("click", onAction); });
    $("slots").addEventListener("click", function (e) {
      var s = e.target.closest(".slot.filled"); if (s) toggle(s.dataset.id);
      else if (e.target.closest('[data-rl="open"]')) openRl();
      else { var x = e.target.closest("[data-nav]"); if (x) onNav(x.dataset.nav); }
    });
    $("rate").addEventListener("click", function (e) {
      var s = e.target.closest("[data-star]");
      if (s) return chooseRate(+s.dataset.star);
      if (e.target.closest("[data-rm]")) return removeRated();
      if (e.target.id === "rate" || e.target.closest("[data-rate-close]")) closeRate();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (!$("dlg").hidden) closeDlg(); else if (!$("rate").hidden) closeRate(); else if (rlOpen) closeRl();
    });
    $("dlg").addEventListener("click", function (e) {
      var a = e.target.closest("[data-dlg]");
      if (a && a.dataset.dlg === "yes") { closeDlg(); startOverFx(); }
      else if (a || e.target.id === "dlg") closeDlg();
    });
    $("view-onb").addEventListener("click", onOnbClick);
    $("view-onb").addEventListener("input", function (e) { if (e.target.matches("input[data-f]")) {
      if (e.target.dataset.f === "age") e.target.value = e.target.value.replace(/\D/g, "").slice(0, 2);   // digits only
      onbDraft[e.target.dataset.f] = e.target.value; onbCheck();
    } });
    $("view-onb").addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target.matches("input")) { e.preventDefault(); onbNext(); } });
    $("view-swipe").addEventListener("click", onSwipeClick);
    initDrag();
    // phone keyboard: keep the Continue button above it (visualViewport shrinks when the keyboard opens)
    function kb() {
      var v = window.visualViewport, k = v ? Math.max(0, Math.round(window.innerHeight - v.height - v.offsetTop)) : 0;
      document.documentElement.style.setProperty("--kb", k + "px");
      keepAbove();
    }
    function keepAbove() {                                          // after the keyboard opens/resizes: field + Continue button sit clear above it
      var ae = document.activeElement, nb = $("onb-body").querySelector(".onb-next");
      if (view === "onb" && ae && ae.matches && ae.matches("#onb-body input") && nb) { var vv = window.visualViewport, vh = vv ? vv.height : window.innerHeight, over = nb.getBoundingClientRect().bottom - (vh - 36);    // keep 36px clear under the button
        if (Math.abs(over) > 2) window.scrollBy({ top: over, behavior: "smooth" });
      }
    }
    if (window.visualViewport) { window.visualViewport.addEventListener("resize", kb); window.visualViewport.addEventListener("scroll", kb); }
    // on focus: bring the field and the Continue button both above the keyboard
    $("view-onb").addEventListener("focusin", function (e) {
      if (e.target.matches("input")) setTimeout(keepAbove, 300); setTimeout(keepAbove, 700);
    });
    $("go").addEventListener("click", go);
    $("btn-retry").addEventListener("click", go);
    $("btn-search").addEventListener("click", function () { openSearch("", true); });
    $("sp-back").addEventListener("click", closeSearch);
    $("sheet-close").addEventListener("click", closeSheet);
    $("sheet-bg").addEventListener("click", closeSheetAll);
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") { if (sheetOpen) closeSheet(); else closeSearch(); } });

    var inp = $("search"), timer = 0;
    inp.addEventListener("input", function (e) {
      $("search-clear").hidden = !e.target.value;
      clearTimeout(timer);
      timer = setTimeout(function () { sq = e.target.value; spShown = PAGE; renderSearch(); }, 120);
    });
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { addRecent(inp.value); e.target.blur(); } });
    $("search-clear").addEventListener("click", function () { setQuery(""); inp.focus(); });

    var sh = $("sheet"), y0 = 0, dy = 0, drag = false;       // drag the sheet down to close it
    sh.addEventListener("touchstart", function (e) {
      if (window.innerWidth >= 800) return;
      if ($("sheet-scroll").scrollTop > 0 && !e.target.closest(".sheet-handle")) return;
      y0 = e.touches[0].clientY; dy = 0; drag = true;
    }, { passive: true });
    sh.addEventListener("touchmove", function (e) {
      if (!drag) return;
      dy = e.touches[0].clientY - y0;
      if (dy > 0) {
        e.preventDefault();                                    // stop page scroll behind the sheet while dragging it down
        sh.classList.add("drag"); sh.style.transform = "translateY(" + dy + "px)";
      } else dy = 0;
    }, { passive: false });                                    // must be non-passive to allow preventDefault
    sh.addEventListener("touchend", function () {
      if (!drag) return;
      drag = false; sh.classList.remove("drag"); sh.style.transform = "";
      if (dy > 120) closeSheetAll();
      dy = 0;
    });
  }
  init();
})();
