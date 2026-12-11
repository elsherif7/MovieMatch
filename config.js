// Site settings. Change mode to "api" once your trained model is behind a server.
window.APP_CONFIG = {
  brand: "MovieMatch",
  minPicks: 5,          // how many movies a person must rate (also unlocks the other models)
  mode: "local",        // "local" = recommend in the browser | "api" = call your Python model
  apiUrl: "/api/recommend",
  // The models shown as buttons on the For You page. `id` is sent to the API as "model".
  models: [
    { id: "content", label: "Content-Based", name: "Content-Based Filtering", about: "Learns which genres you like from your ratings." },
    { id: "itemknn", label: "Item-Based CF", name: "Item-Based Collaborative Filtering (ItemKNN)", about: "Looks at each movie you rated and finds its nearest neighbours." },
    { id: "als", label: "Matrix Factorization", name: "Matrix Factorization (ALS)", about: "Maps you and every movie into hidden taste factors and matches them." },
    { id: "hybrid", label: "Hybrid", name: "Hybrid (Item-Based + Matrix Factorization)", about: "Blends the item-based and matrix factorization models for one combined ranking." }
  ],
  defaultModel: "content",
  trailerStart: 8,      // trailers play a very short clip: start at this second ...
  trailerSeconds: 20,   // ... and stop after this many seconds
  // Shown in the "Made by" band on the Home page. Fill these in; empty values are simply not shown.
  course: "Introduction to AI",
  term: "Fall 2026",
  department: "Computer Engineering Department",
  supervisor: "Dr. Yusra Maatouq",
  team: ["Fares Etweabi", "Abdulrahman Elsharif", "Mohammed Ben Abdullah"]
};
