// Live progress screen (#/run/:id): SSE events, phase progress bar, log, and clean error states.

import { subscribeAuditEvents, startAudit } from "../api.js";
import { t } from "../i18n.js";
import { el, clear, iconSvg } from "../dom.js";

const PHASES = [
  "start",
  "home",
  "robots",
  "sitemap",
  "pages",
  "canonical",
  "pagespeed",
  "scoring"
];

export function renderProgressView(container, runId, ctx) {
  const { lang, navigate, state, announce } = ctx;
  clear(container);

  const startedAt = Date.now();
  let currentPhaseIdx = 0;
  let unsubscribe = null;
  let timerId = null;
  let finished = false;
  const logEntries = [];

  const elapsedEl = el("span", { className: "progress-elapsed" }, t(lang, "progressElapsed", { seconds: "0" }));
  const targetLabel = state.lastRequest && state.lastRequest.target ? state.lastRequest.target : runId;

  const progressFill = el("div", { className: "progress-bar-fill" });
  const progressBar = el(
    "div",
    {
      className: "progress-bar",
      role: "progressbar",
      "aria-valuemin": "0",
      "aria-valuemax": "100",
      "aria-valuenow": "8"
    },
    progressFill
  );

  const phaseList = el(
    "ol",
    { className: "phase-list" },
    ...PHASES.map((phase, idx) =>
      el(
        "li",
        { className: idx === 0 ? "phase-step is-active" : "phase-step", dataset: { phase } },
        el("span", { className: "phase-dot", "aria-hidden": "true" }),
        el("span", { className: "phase-name" }, t(lang, `phase_${phase}`))
      )
    )
  );

  const liveMessage = el("p", { className: "progress-current", "aria-live": "polite" }, t(lang, "progressWaiting"));
  const logPlaceholder = el(
    "li",
    { className: "log-row log-placeholder" },
    el("span", { className: "log-time" }, "0.0s"),
    el("span", { className: "log-msg" }, t(lang, "progressWaiting"))
  );
  const logList = el("ul", { className: "progress-log" }, logPlaceholder);
  const errorHost = el("div", { className: "progress-error-host", hidden: true });
  const runningBody = el(
    "div",
    { className: "progress-running" },
    progressBar,
    liveMessage,
    phaseList,
    el(
      "div",
      { className: "log-panel" },
      el("h2", { className: "log-title" }, t(lang, "progressLogTitle")),
      logList
    )
  );

  const card = el(
    "section",
    { className: "progress-card", "aria-labelledby": "progress-heading" },
    el(
      "div",
      { className: "progress-header" },
      el("p", { className: "eyebrow" }, t(lang, "progressEyebrow")),
      el("h1", { id: "progress-heading", className: "page-title" }, t(lang, "progressTitle")),
      el("p", { className: "progress-target" }, targetLabel),
      el("div", { className: "progress-meta-row" }, el("span", null, t(lang, "progressSubtitle")), elapsedEl)
    ),
    runningBody,
    errorHost
  );

  container.appendChild(card);

  function updatePhase(phaseName) {
    const idx = PHASES.indexOf(phaseName);
    if (idx !== -1 && idx >= currentPhaseIdx) {
      currentPhaseIdx = idx;
    }
    const pct = Math.min(96, Math.round(((currentPhaseIdx + 1) / PHASES.length) * 100));
    progressFill.style.width = `${pct}%`;
    progressBar.setAttribute("aria-valuenow", String(pct));

    const steps = phaseList.querySelectorAll(".phase-step");
    steps.forEach((stepEl, i) => {
      stepEl.classList.toggle("is-done", i < currentPhaseIdx);
      stepEl.classList.toggle("is-active", i === currentPhaseIdx);
    });
  }

  function appendLog(ev) {
    if (logPlaceholder.parentNode === logList) {
      logList.removeChild(logPlaceholder);
    }
    const secs = typeof ev.t === "number" ? (ev.t / 1000).toFixed(1) : ((Date.now() - startedAt) / 1000).toFixed(1);
    const phaseText = PHASES.includes(ev.phase) ? t(lang, `phase_${ev.phase}`) : ev.phase || "";
    logEntries.push({ secs, phaseText, message: ev.message });

    const row = el(
      "li",
      { className: "log-row" },
      el("span", { className: "log-time" }, `${secs}s`),
      phaseText ? el("span", { className: "log-phase" }, phaseText) : null,
      el("span", { className: "log-msg" }, ev.message || "")
    );
    logList.appendChild(row);
    logList.scrollTop = logList.scrollHeight;
  }

  function showError(apiErr) {
    finished = true;
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
    runningBody.hidden = true;
    errorHost.hidden = false;
    clear(errorHost);

    const code = (apiErr && apiErr.code) || "internal";
    const isUnreachable = code === "unreachable";
    const titleKey = isUnreachable
      ? "errorUnreachableTitle"
      : code === "not-found"
        ? "errorNotFoundTitle"
        : code === "bad-request"
          ? "errorBadRequestTitle"
          : "errorInternalTitle";

    const tips = isUnreachable ? t(lang, "errorUnreachableTips") : [];

    const retryBtn = state.lastRequest
      ? el(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            onClick: async () => {
              retryBtn.disabled = true;
              try {
                const res = await startAudit(state.lastRequest);
                navigate(`#/run/${encodeURIComponent(res.id)}`);
              } catch (err) {
                retryBtn.disabled = false;
                showError({ code: err.code || "internal", error: err.message });
              }
            }
          },
          iconSvg("reset", 16),
          t(lang, "retryBtn")
        )
      : null;

    errorHost.appendChild(
      el(
        "div",
        { className: "error-box", role: "alert" },
        el(
          "div",
          { className: "error-box-head" },
          iconSvg("alert", 22),
          el("h2", null, t(lang, titleKey))
        ),
        isUnreachable ? el("p", null, t(lang, "errorUnreachableBody")) : null,
        code === "not-found" ? el("p", null, t(lang, "errorNotFoundBody")) : null,
        apiErr && apiErr.error ? el("p", { className: "error-detail" }, apiErr.error) : null,
        Array.isArray(tips) && tips.length > 0
          ? el("ul", { className: "error-tips" }, ...tips.map((tip) => el("li", null, tip)))
          : null,
        el(
          "div",
          { className: "error-actions" },
          retryBtn,
          el("a", { className: "btn btn-secondary", href: "#/" }, t(lang, "backToStartBtn"))
        )
      )
    );
    announce(t(lang, titleKey));
  }

  progressFill.style.width = "8%";
  timerId = setInterval(() => {
    const secs = Math.floor((Date.now() - startedAt) / 1000);
    elapsedEl.textContent = t(lang, "progressElapsed", { seconds: String(secs) });
  }, 500);

  unsubscribe = subscribeAuditEvents(runId, {
    onProgress: (ev) => {
      if (finished) return;
      if (ev.phase) updatePhase(ev.phase);
      if (ev.message) liveMessage.textContent = ev.message;
      appendLog(ev);
    },
    onDone: (payload) => {
      if (finished) return;
      finished = true;
      if (timerId) {
        clearInterval(timerId);
        timerId = null;
      }
      progressFill.style.width = "100%";
      progressBar.setAttribute("aria-valuenow", "100");
      const targetId = (payload && payload.id) || runId;
      navigate(`#/report/${encodeURIComponent(targetId)}`, { replace: true });
    },
    onError: (err) => {
      if (finished) return;
      showError(err);
    }
  });

  return () => {
    finished = true;
    if (unsubscribe) unsubscribe();
    if (timerId) clearInterval(timerId);
  };
}
