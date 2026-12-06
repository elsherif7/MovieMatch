// Site settings. Change mode to "api" once your trained model is behind a server.
window.APP_CONFIG = {
  brand: "MovieMatch",
  minPicks: 3,          // how many movies a person must pick
  mode: "local",        // "local" = recommend in the browser | "api" = call your Python model
  apiUrl: "/api/recommend",
  trailerStart: 8,      // trailers play a very short clip: start at this second ...
  trailerSeconds: 20,   // ... and stop after this many seconds
  // Shown in the "Made by" band on the Home page. Fill these in; empty values are simply not shown.
  course: "Introduction to AI",
  term: "Fall 2026",
  department: "Computer Engineering Department",
  supervisor: "Dr. Yusra Maatouq",
  team: ["Abdulrahman Zakaria Elsharif", "Fares Esam Etweabi", "Mohammed Almoldy Ben Abdullah"]
};
