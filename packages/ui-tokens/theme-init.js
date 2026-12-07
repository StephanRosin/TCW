/* global localStorage, matchMedia, document */
// Classic (blocking) script in <head>: sets data-theme before the first paint, so dark visitors get
// no white flash. Injected by vite-plugin.ts as /theme-init.js; CSP allows it via 'self'.
// Same mapping as themeFromStored in src/theme.ts (theme.test.ts checks both agree).
(function () {
  var stored = null;
  try {
    stored = localStorage.getItem("tcw-theme");
  } catch {
    /* no localStorage */
  }
  var dark = stored === "dunkel" || stored === "nacht" || stored === "night" || stored === "schiefer";
  if (!stored) dark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dunkel" : "hell";
})();
