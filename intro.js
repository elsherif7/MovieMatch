/* Splash: department logo, then streaks of colour (original animation, in the spirit of a studio logo sting). Once per visit; tap to skip. */
(function () {
  "use strict";
  var el = document.getElementById("intro");
  if (!el) return;
  function done() { if (el.parentNode) el.parentNode.removeChild(el); }
  var seen = false, reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  try { seen = sessionStorage.getItem("mm-intro") === "1"; sessionStorage.setItem("mm-intro", "1"); } catch (e) {}
  if (seen || reduce || /[?&]nointro/.test(location.search)) { done(); return; }

  var colors = ["#5fc3d6", "#2aa5bf", "#4a4d55", "#ffc53d", "#ffffff", "#5fc3d6", "#8fe0ee"], box = document.getElementById("intro-bars"), n = 34, html = "";
  for (var i = 0; i < n; i++) {
    var x = (i / n) * 100 + Math.random() * 2, w = 0.5 + Math.random() * 2.2, d = (1.95 + Math.random() * 0.55).toFixed(2);
    html += '<i style="--x:' + x.toFixed(1) + '%;--w:' + w.toFixed(1) + '%;--c:' + colors[Math.floor(Math.random() * colors.length)] +
      ';--d:' + d + 's;--s:' + ((Math.random() - .5) * 6).toFixed(1) + '%"></i>';
  }
  box.innerHTML = html;
  /* Phones only allow sound after a tap, so the first tap starts both the sound and the animation. A second tap skips. */
  var audio = null;
  try { audio = new Audio("intro.mp3"); audio.preload = "auto"; } catch (e) {}
  el.addEventListener("click", function () {
    if (!el.classList.contains("go")) {
      el.classList.add("go");
      if (audio) { var p = audio.play(); if (p && p.catch) p.catch(function () {}); }
      setTimeout(done, 4300);
    } else {
      el.classList.add("skip");
      if (audio) { try { audio.pause(); } catch (e) {} }
      setTimeout(done, 300);
    }
  });
})();
