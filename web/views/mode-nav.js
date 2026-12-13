// Switch between the two things geocheck does: auditing a site and measuring AI visibility.

import { el } from "../dom.js";
import { t } from "../i18n.js";

export function modeNav(lang, current) {
  const link = (mode, href, key) =>
    el("a", { className: "mode-link", href, "aria-current": current === mode ? "page" : null }, t(lang, key));
  return el(
    "nav",
    { className: "mode-nav", "aria-label": t(lang, "modeNavLabel") },
    link("audit", "#/", "modeAudit"),
    link("visibility", "#/visibility", "modeVisibility")
  );
}
