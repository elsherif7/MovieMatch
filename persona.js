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
  var STRENGTHS = {
    Adventurous: ["Never scared of the unknown", "Great energy", "Always up for a plan"],
    Emotional: ["Deep empathy", "Loyal to the end", "Remembers the little things"],
    Analytical: ["Spots details others miss", "Patient thinker", "Hard to fool"],
    Playful: ["Brings the good mood", "Easy to be around", "Finds the fun in anything"],
    Edgy: ["Calm under pressure", "Loves a good twist", "Not easily shocked"]
  };
  var NIGHT = {
    Adventurous: "A big screen, loud sound and a full bowl of popcorn. You want the whole ride.",
    Emotional: "Lights low, a blanket and nobody talking. Tissues nearby, just in case.",
    Analytical: "Phone away and full focus, then a long chat afterwards about what it all meant.",
    Playful: "Friends on the sofa, snacks everywhere and quotes you will repeat for weeks.",
    Edgy: "Late at night with the lights off. The darker the better."
  };
  var MATCH = { Adventurous: "The Dreamer", Emotional: "The Joker", Analytical: "The Explorer", Playful: "The Detective", Edgy: "The Dreamer" };
  function eraOf(y) { return y < 1965 ? ["Golden age", "You love the classics from the early days of cinema."] : y < 1980 ? ["Old school", "You prefer the films of the 60s and 70s."] : y < 1990 ? ["80s soul", "Big hair, big ideas, big movies."] : ["90s kid", "You are at home in the 90s."]; }
  function analyze(picks) {
    var sc = {}, k, n = 0, genre = {};
    Object.keys(TRAITS).forEach(function (t) { sc[t] = 0; });
    (picks || []).forEach(function (p) {
      var w = (0.1 + ((p.stars || 4) - 1) * 0.225) * (p.w || 1), gs = p.genres || [];      // 5 stars pull hard, 3 a bit, 1 almost nothing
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
    var ys = 0, yn = 0, rs = 0, rn = 0, ss = 0, sn = 0, sig = null;
    (picks || []).forEach(function (p) {
      if (p.year) { ys += p.year; yn++; }
      if (p.rating) { rs += p.rating; rn++; }
      if (p.stars) { ss += p.stars; sn++; if (!sig || p.stars > sig.stars) sig = p; }
    });
    var era = yn ? eraOf(ys / yn) : null, avgR = rn ? rs / rn : 0, avgS = sn ? ss / sn : 4;
    var taste = !rn ? null : avgR >= 7.6 ? ["Critic's choice", "You go for the films everyone calls great."] : avgR >= 6.6 ? ["Balanced", "A good mix of acclaimed films and fun ones."] : ["Guilty pleasures", "You watch what you enjoy, not what is fashionable."];
    var rater = avgS >= 4.4 ? ["Generous", "You give out stars easily. You enjoy movies."] : avgS >= 3.4 ? ["Fair", "You rate with care."] : ["Tough critic", "Hard to impress, so your 5 stars mean a lot."];
    var favs = Object.keys(genre).sort(function (a, b) { return genre[b] - genre[a]; }).slice(0, 3);
    return {
      top: top,
      title: "The " + ADJ[second === top ? keys[1] : second] + " " + NOUN[top],
      tagline: (/^[aeiou]/i.test(top) ? "An " : "A ") + top.toLowerCase() + " viewer " + MIX[second],
      about: ABOUT[top] + " You also lean towards " + favs.join(", ").replace(/, ([^,]*)$/, " and $1") + ".",
      character: CHARACTER[top],
      strengths: STRENGTHS[top], night: NIGHT[top], match: MATCH[top],
      stats: [era && { k: "Era", v: era[0], d: era[1] }, taste && { k: "Taste", v: taste[0], d: taste[1] }, { k: "Rating style", v: rater[0], d: rater[1] }].filter(Boolean),
      favs: favs,
      signature: sig ? sig.id : null,
      traits: traits
    };
  }
  window.Persona = { analyze: analyze };
})();
