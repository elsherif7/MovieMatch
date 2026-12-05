// Site settings. Change mode to "api" once your trained model is behind a server.
window.APP_CONFIG = {
  brand: "MovieMatch",
  minPicks: 3,          // how many movies a person must pick
  mode: "local",        // "local" = recommend in the browser | "api" = call your Python model
  apiUrl: "/api/recommend"
};
