// Live measurement (#/visibility/run/:id): answers as they come in, with a way to stop.

import { engineName, followMeasurement, stopMeasurement } from "../visibility-api.js";
import { t } from "../i18n.js";
import { el, clear, iconSvg } from "../dom.js";

const OUTCOMES = { named: "visOutcomeNamed", "not-named": "visOutcomeNotNamed", "not-measured": "visOutcomeNotMeasured" };

export function renderVisibilityProgressView(container, runId, ctx) {
  const { lang, navigate, announce } = ctx;
  clear(container);
  let finished = false;

  const fill = el("div", { className: "progress-bar-fill" });
  fill.style.width = "0%";
  const bar = el(
    "div",
    { className: "progress-bar", role: "progressbar", "aria-labelledby": "vis-progress-heading", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0" },
    fill
  );
  const count = el("p", { className: "progress-current", role: "status" }, t(lang, "visProgressWaiting"));
  const log = el("ul", { className: "vis-log" });
  const logPanel = el("div", { className: "log-panel", hidden: true }, el("h2", { className: "vis-log-title" }, t(lang, "visProgressLog")), log);
  const stopNote = el("p", { className: "field-error", role: "alert", hidden: true });
  const stopBtn = el(
    "button",
    {
      type: "button",
      className: "btn btn-secondary",
      onClick: async () => {
        stopBtn.disabled = true;
        stopNote.hidden = true;
        count.textContent = t(lang, "visStopping");
        try {
          await stopMeasurement(runId);
        } catch (err) {
          if (finished) return;
          stopBtn.disabled = false;
          stopNote.textContent = err.message;
          stopNote.hidden = false;
        }
      }
    },
    t(lang, "visStop")
  );

  const body = el("div", null, el("p", { className: "muted-note vis-progress-hint" }, t(lang, "visProgressHint")), bar, count, stopBtn, stopNote, logPanel);
  const card = el(
    "section",
    { className: "progress-card", "aria-labelledby": "vis-progress-heading" },
    el("h1", { id: "vis-progress-heading", className: "page-title" }, t(lang, "visProgressTitle")),
    body
  );
  container.appendChild(card);

  function onProgress(ev) {
    if (finished) return;
    const pct = Math.round((ev.done / Math.max(1, ev.total)) * 100);
    fill.style.width = `${pct}%`;
    bar.setAttribute("aria-valuenow", String(pct));
    if (!stopBtn.disabled) count.textContent = t(lang, "visProgressCount", { done: ev.done, total: ev.total });
    logPanel.hidden = false;
    // Newest first: what just happened stays in sight without scrolling.
    log.prepend(
      el(
        "li",
        null,
        el(
          "span",
          { className: `vis-outcome is-${ev.outcome}` },
          el("span", { className: "vis-dot", "aria-hidden": "true" }),
          t(lang, OUTCOMES[ev.outcome]),
          ev.cited ? `, ${t(lang, "visOutcomeCited")}` : ""
        ),
        el("span", { className: "vis-log-question" }, ev.prompt),
        el("span", { className: "vis-log-engine" }, engineName(ev.engine)),
        ev.error ? el("span", { className: "vis-log-error" }, ev.error) : null
      )
    );
  }

  function onError(err) {
    if (finished) return;
    finished = true;
    const nothing = err?.code === "nothing-measured";
    const missing = err?.code === "not-found";
    const titleKey = nothing ? "visErrorNothing" : missing ? "visErrorNotFound" : "visErrorInternal";
    clear(card);
    card.append(
      el(
        "div",
        { className: "error-box", role: "alert" },
        el("div", { className: "error-box-head" }, iconSvg("alert", 22), el("h1", { id: "vis-progress-heading" }, t(lang, titleKey))),
        nothing || missing ? el("p", null, t(lang, nothing ? "visErrorNothingBody" : "visErrorNotFoundBody")) : null,
        !missing && (err?.error || err?.message) ? el("p", { className: "error-detail" }, err.error || err.message) : null,
        el("div", { className: "error-actions" }, el("a", { className: "btn btn-primary", href: "#/visibility" }, t(lang, "visBackToForm")))
      )
    );
    announce(t(lang, titleKey));
  }

  const unsubscribe = followMeasurement(runId, {
    onProgress,
    onError,
    onDone: (data) => {
      if (finished) return;
      finished = true;
      navigate(`#/visibility/report/${encodeURIComponent(data?.id || runId)}`, { replace: true });
    }
  });

  return () => {
    finished = true;
    unsubscribe();
  };
}
