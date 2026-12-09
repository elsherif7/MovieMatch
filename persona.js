/* Movie personality from the titles someone picked. Pure logic, no page access.
   Persona.analyze([{ genres: [...], stars: 1..5 }]) -> { title, tagline, about, character, traits:[{label,pct}], top } */
(function () {
  "use strict";
  var TRAITS = {
    Adventurous: ["Action", "Adventure", "Sci-Fi", "War", "Western", "Fantasy"],
    Emotional:   ["Drama", "Romance", "Musical"],
    Analytical:  ["Mystery", "Crime", "Thriller", "Film-Noir", "Documentary", "Sci-Fi"],
    Playful:     ["Comedy", "Children's", "Animation", "Musical", "Fantasy"],
    Edgy:        ["Horror", "Thriller", "Crime", "Film-Noir"]
  };
  var NOUN = { Adventurous: "Explorer", Emotional: "Dreamer", Analytical: "Detective", Playful: "Joker", Edgy: "Night Owl" };
  var ADJ = { Adventurous: "Fearless", Emotional: "Heartfelt", Analytical: "Sharp", Playful: "Cheerful", Edgy: "Daring" };
  var ABOUT = {
    Adventurous: "You want a story that moves. Big journeys, high stakes and a hero who does not stop. You get bored fast when nothing happens.",
    Emotional: "You watch with your heart. A film is great when it makes you feel something, and you remember how a story felt long after you forget the plot.",
    Analytical: "You like to work things out. You spot the clue, guess the twist and enjoy being kept guessing until the very end.",
    Playful: "You watch to enjoy yourself. Good jokes, warm characters and a story that leaves you smiling matter more to you than anything heavy.",
    Edgy: "You like the dark side of a story. Tension, fear and morally grey people do not scare you, they pull you in."
  };
  var CHARACTER = {
    Adventurous: "The Hero Who Answers the Call. Brave, restless and always ready for the next road.",
    Emotional: "The Loyal Heart. The one who feels everything and holds the group together.",
    Analytical: "The Mastermind. Calm, observant and always three steps ahead.",
    Playful: "The Life of the Party. The friend who makes every scene lighter.",
    Edgy: "The Anti-Hero. Mysterious, hard to read and never boring."
  };
  var MIX = {
    Adventurous: "with a taste for adventure", Emotional: "with a big heart", Analytical: "with a curious mind",
    Playful: "with a sense of humour", Edgy: "with a dark streak"
  };
  function analyze(picks) {
    var sc = {}, k, n = 0, genre = {};
    Object.keys(TRAITS).forEach(function (t) { sc[t] = 0; });
    (picks || []).forEach(function (p) {
      var w = (p.stars || 4) / 5, gs = p.genres || [];
      if (!gs.length) return;
      n++;
      gs.forEach(function (g) {
        genre[g] = (genre[g] || 0) + w;
        Object.keys(TRAITS).forEach(function (t) { if (TRAITS[t].indexOf(g) >= 0) sc[t] += w / gs.length; });
      });
    });
    if (!n) return null;
    var keys = Object.keys(TRAITS).sort(function (a, b) { return sc[b] - sc[a]; });
    var top = keys[0], second = keys[1], mx = sc[top] || 1;
    var traits = keys.map(function (t) { return { label: t, pct: Math.max(12, Math.round(sc[t] / mx * 94)) }; });
    var favs = Object.keys(genre).sort(function (a, b) { return genre[b] - genre[a]; }).slice(0, 3);
    return {
      top: top,
      title: "The " + ADJ[second === top ? keys[1] : second] + " " + NOUN[top],
      tagline: "A " + top.toLowerCase() + " viewer " + MIX[second],
      about: ABOUT[top] + " You also lean towards " + favs.join(", ").replace(/, ([^,]*)$/, " and $1") + ".",
      character: CHARACTER[top],
      traits: traits
    };
  }
  window.Persona = { analyze: analyze };
})();
