// Runs before the stylesheet so the saved or system theme applies without a flash.
// A separate file because the server's CSP forbids inline scripts.
(function () {
  try {
    var saved = localStorage.getItem("geocheck.theme");
    var theme =
      saved === "dark" || saved === "light"
        ? saved
        : window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    document.documentElement.dataset.theme = theme;
  } catch (e) {}
})();
