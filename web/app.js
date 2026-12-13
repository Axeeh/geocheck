// Dashboard entry point: hash router, theme manager, language manager, and chrome wiring.

import { isMockMode } from "./api.js";
import { detectLang, saveLang, t } from "./i18n.js";
import { el, clear, iconSvg } from "./dom.js";
import { renderStartView } from "./views/start.js";
import { renderProgressView } from "./views/progress.js";
import { renderReportView } from "./views/report.js";
import { renderVisibilityStartView } from "./views/visibility-start.js";
import { renderVisibilityProgressView } from "./views/visibility-progress.js";
import { renderVisibilityReportView } from "./views/visibility-report.js";

const THEME_STORAGE_KEY = "geocheck.theme";

const state = {
  lang: detectLang(),
  theme: detectTheme(),
  lastRequest: null,
  historyCache: [],
  reportCache: null,
  reportUi: null,
  visibilityDraft: null
};

let cleanupCurrentView = null;

function detectTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Ignore storage errors.
  }
  if (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage errors.
  }
}

function announce(message) {
  const region = document.getElementById("sr-announcer");
  if (!region) return;
  region.textContent = "";
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}

function parseRoute() {
  const raw = window.location.hash || "#/";
  const hash = raw.startsWith("#") ? raw.slice(1) : raw;
  const clean = hash.startsWith("/") ? hash : "/" + hash;

  const runMatch = clean.match(/^\/run\/([^/?#]+)/);
  if (runMatch) return { name: "run", id: decodeURIComponent(runMatch[1]) };

  const reportMatch = clean.match(/^\/report\/([^/?#]+)/);
  if (reportMatch) return { name: "report", id: decodeURIComponent(reportMatch[1]) };

  const visibility = clean.match(/^\/visibility(?:\/(run|report)\/([^/?#]+))?(?:\?(.*))?$/);
  if (visibility) {
    const [, page, id, query] = visibility;
    if (page) return { name: `visibility-${page}`, id: decodeURIComponent(id) };
    return { name: "visibility", domain: new URLSearchParams(query || "").get("domain") || "" };
  }

  return { name: "start" };
}

function navigate(hash, { replace = false } = {}) {
  if (replace) {
    const url = new URL(window.location.href);
    url.hash = hash;
    window.history.replaceState(null, "", url.toString());
    renderRoute();
  } else if (window.location.hash === hash) {
    renderRoute();
  } else {
    window.location.hash = hash;
  }
}

function renderChrome(route) {
  document.documentElement.lang = state.lang;

  const skipLink = document.getElementById("skip-link");
  if (skipLink) skipLink.textContent = t(state.lang, "skipToContent");

  const tagline = document.getElementById("brand-tagline");
  if (tagline) tagline.textContent = t(state.lang, "appTagline");

  const footerNote = document.getElementById("footer-note");
  if (footerNote) footerNote.textContent = t(state.lang, "footerNote");

  const mockBar = document.getElementById("mock-bar");
  if (mockBar) {
    if (isMockMode()) {
      mockBar.hidden = false;
      mockBar.textContent = t(state.lang, "mockBanner");
    } else {
      mockBar.hidden = true;
    }
  }

  const navActions = document.getElementById("topbar-actions");
  if (!navActions) return;
  clear(navActions);

  if (route.name !== "start" && route.name !== "visibility") {
    const measuring = route.name.startsWith("visibility-");
    navActions.appendChild(
      el(
        "a",
        { className: "btn btn-ghost btn-sm nav-new-btn", href: measuring ? "#/visibility" : "#/" },
        t(state.lang, measuring ? "navNewVisibility" : "navNewAudit")
      )
    );
  }

  // Bilingual EN / IT segmented toggle
  const langToggle = el(
    "button",
    {
      type: "button",
      className: "btn btn-chrome",
      "aria-label": t(state.lang, "langToggleLabel"),
      title: t(state.lang, "langToggleLabel"),
      onClick: () => {
        state.lang = state.lang === "en" ? "it" : "en";
        saveLang(state.lang);
        renderRoute({ preserveScroll: true });
      }
    },
    el("span", { className: state.lang === "en" ? "lang-opt is-active" : "lang-opt" }, "EN"),
    el("span", { className: "lang-sep", "aria-hidden": "true" }, "/"),
    el("span", { className: state.lang === "it" ? "lang-opt is-active" : "lang-opt" }, "IT")
  );

  const nextTheme = state.theme === "dark" ? "light" : "dark";
  const themeLabel = t(state.lang, nextTheme === "dark" ? "themeToggleToDark" : "themeToggleToLight");
  const themeToggle = el(
    "button",
    {
      type: "button",
      className: "btn btn-chrome btn-theme",
      "aria-label": themeLabel,
      title: themeLabel,
      onClick: () => {
        applyTheme(nextTheme);
        renderChrome(parseRoute());
      }
    },
    iconSvg(state.theme === "dark" ? "sun" : "moon", 17),
    el("span", { className: "theme-btn-text" }, t(state.lang, state.theme === "dark" ? "themeLight" : "themeDark"))
  );

  navActions.appendChild(langToggle);
  navActions.appendChild(themeToggle);
}

function renderRoute({ preserveScroll = false } = {}) {
  if (typeof cleanupCurrentView === "function") {
    cleanupCurrentView();
    cleanupCurrentView = null;
  }

  const route = parseRoute();
  renderChrome(route);

  const main = document.getElementById("app-main");
  if (!main) return;
  if (!preserveScroll) {
    window.scrollTo(0, 0);
  }

  const ctx = {
    lang: state.lang,
    navigate,
    state,
    announce
  };

  if (route.name === "run") {
    document.title = `${t(state.lang, "progressTitle")} - ${t(state.lang, "appName")}`;
    cleanupCurrentView = renderProgressView(main, route.id, ctx);
  } else if (route.name === "report") {
    document.title = `${t(state.lang, "appName")} - ${route.id}`;
    cleanupCurrentView = renderReportView(main, route.id, ctx);
  } else if (route.name === "visibility") {
    document.title = `${t(state.lang, "modeVisibility")} - ${t(state.lang, "appName")}`;
    cleanupCurrentView = renderVisibilityStartView(main, route, ctx);
  } else if (route.name === "visibility-run") {
    document.title = `${t(state.lang, "visProgressTitle")} - ${t(state.lang, "appName")}`;
    cleanupCurrentView = renderVisibilityProgressView(main, route.id, ctx);
  } else if (route.name === "visibility-report") {
    document.title = `${t(state.lang, "modeVisibility")} - ${t(state.lang, "appName")}`;
    cleanupCurrentView = renderVisibilityReportView(main, route.id, ctx);
  } else {
    document.title = `${t(state.lang, "appName")} - ${t(state.lang, "appTagline")}`;
    cleanupCurrentView = renderStartView(main, ctx);
  }
}

applyTheme(state.theme);
// The hash is the route, so the skip link moves the focus without touching it.
document.getElementById("skip-link")?.addEventListener("click", (ev) => {
  ev.preventDefault();
  document.getElementById("app-main")?.focus();
});
window.addEventListener("hashchange", renderRoute);
renderRoute();
