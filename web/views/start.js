// Start screen (#/): target input, collapsible options, and local audit history.

import { startAudit, getHistory, deleteHistory } from "../api.js";
import { t, formatDate } from "../i18n.js";
import { el, clear, iconSvg, renderSparklineSvg } from "../dom.js";
import { modeNav } from "./mode-nav.js";
import { bandFor, groupHistoryTrends, normalizeTarget, scoreLabel } from "../score.js";

export function renderStartView(container, ctx) {
  const { lang, navigate, state, announce } = ctx;
  clear(container);

  const last = state.lastRequest || {};
  let isSubmitting = false;
  let confirmingDeleteId = null;
  let historyItems = null;
  let historyError = null;

  const targetInput = el("input", {
    id: "audit-target",
    name: "target",
    type: "text",
    className: "target-input",
    placeholder: t(lang, "targetPlaceholder"),
    value: last.target || "",
    autocomplete: "off",
    spellcheck: "false",
    "aria-describedby": "audit-target-help"
  });

  const errorMsg = el("p", {
    id: "audit-target-error",
    className: "field-error",
    role: "alert",
    hidden: true
  });

  const maxPagesInput = el("input", {
    id: "opt-max-pages",
    name: "maxPages",
    type: "number",
    min: "1",
    max: "500",
    placeholder: "30",
    value: last.maxPages ? String(last.maxPages) : ""
  });

  const phonePrefixInput = el("input", {
    id: "opt-phone-prefix",
    name: "phonePrefix",
    type: "text",
    placeholder: t(lang, "optPhonePrefixPlaceholder"),
    value: last.phonePrefix || ""
  });

  const pageSpeedInput = el("input", {
    id: "opt-pagespeed",
    name: "pageSpeed",
    type: "checkbox",
    checked: Boolean(last.pageSpeed)
  });

  const submitBtn = el(
    "button",
    { type: "submit", className: "btn btn-primary btn-analyze" },
    t(lang, "analyzeBtn")
  );

  function showFormError(msg) {
    errorMsg.textContent = msg;
    errorMsg.hidden = false;
    targetInput.setAttribute("aria-invalid", "true");
  }

  function clearFormError() {
    errorMsg.textContent = "";
    errorMsg.hidden = true;
    targetInput.removeAttribute("aria-invalid");
  }

  targetInput.addEventListener("input", () => {
    if (!errorMsg.hidden) clearFormError();
  });

  async function handleSubmit(ev) {
    ev.preventDefault();
    if (isSubmitting) return;

    const target = targetInput.value.trim();
    if (!target) {
      showFormError(t(lang, "targetEmptyError"));
      targetInput.focus();
      return;
    }

    clearFormError();
    const payload = { target };
    const maxPagesVal = Number.parseInt(maxPagesInput.value.trim(), 10);
    if (!Number.isNaN(maxPagesVal) && maxPagesVal > 0) {
      payload.maxPages = maxPagesVal;
    }
    const prefix = phonePrefixInput.value.trim();
    if (prefix) payload.phonePrefix = prefix;
    if (pageSpeedInput.checked) payload.pageSpeed = true;

    state.lastRequest = payload;
    isSubmitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = t(lang, "analyzingBtn");

    try {
      const res = await startAudit(payload);
      navigate(`#/run/${encodeURIComponent(res.id)}`);
    } catch (err) {
      isSubmitting = false;
      submitBtn.disabled = false;
      submitBtn.textContent = t(lang, "analyzeBtn");
      showFormError(err.message || t(lang, "errorInternalTitle"));
    }
  }

  const examples = [
    "example.com",
    "http://localhost:3000",
    "C:\\sites\\my-site"
  ];

  const exampleChips = el(
    "div",
    { className: "example-chips" },
    el("span", { className: "example-label" }, t(lang, "targetExamplesLabel")),
    ...examples.map((sample) =>
      el(
        "button",
        {
          type: "button",
          className: "chip-example",
          onClick: () => {
            targetInput.value = sample;
            clearFormError();
            targetInput.focus();
          }
        },
        sample
      )
    )
  );

  const optionsDetails = el(
    "details",
    { className: "options-disclosure", open: Boolean(last.maxPages || last.phonePrefix || last.pageSpeed) },
    el("summary", { className: "options-summary" }, iconSvg("chevron", 16), t(lang, "optionsSummary")),
    el(
      "div",
      { className: "options-grid" },
      el(
        "div",
        { className: "field-group" },
        el("label", { for: "opt-max-pages" }, t(lang, "optMaxPagesLabel")),
        maxPagesInput,
        el("p", { className: "field-hint" }, t(lang, "optMaxPagesHint"))
      ),
      el(
        "div",
        { className: "field-group" },
        el("label", { for: "opt-phone-prefix" }, t(lang, "optPhonePrefixLabel")),
        phonePrefixInput,
        el("p", { className: "field-hint" }, t(lang, "optPhonePrefixHint"))
      ),
      el(
        "div",
        { className: "field-group field-group-check" },
        el(
          "label",
          { className: "checkbox-label", for: "opt-pagespeed" },
          pageSpeedInput,
          el(
            "span",
            null,
            el("strong", null, t(lang, "optPageSpeedLabel")),
            el("span", { className: "field-hint" }, t(lang, "optPageSpeedHint"))
          )
        )
      )
    )
  );

  const form = el(
    "form",
    { className: "audit-form", onSubmit: handleSubmit, novalidate: true },
    el("label", { className: "target-label", for: "audit-target" }, t(lang, "targetLabel")),
    el("div", { className: "target-row" }, targetInput, submitBtn),
    errorMsg,
    el("p", { id: "audit-target-help", className: "target-helper" }, t(lang, "targetHelper")),
    exampleChips,
    optionsDetails
  );

  const hero = el(
    "section",
    { className: "start-hero", "aria-labelledby": "start-heading" },
    el("p", { className: "eyebrow" }, t(lang, "startEyebrow")),
    el("h1", { id: "start-heading", className: "display-title" }, t(lang, "startTitle")),
    el("p", { className: "lead" }, t(lang, "startLead")),
    form
  );

  const historyContent = el("div", { className: "history-content" });
  const historySection = el(
    "section",
    { className: "history-section", "aria-labelledby": "history-heading" },
    el(
      "div",
      { className: "section-head" },
      el("h2", { id: "history-heading" }, t(lang, "historyTitle")),
      el("p", { className: "section-sub" }, t(lang, "historySubtitle"))
    ),
    historyContent
  );

  function renderHistoryBody() {
    clear(historyContent);

    if (historyError) {
      historyContent.appendChild(el("p", { className: "notice notice-error" }, historyError));
      return;
    }

    if (historyItems === null) {
      historyContent.appendChild(el("p", { className: "muted-note" }, t(lang, "historyLoading")));
      return;
    }

    if (historyItems.length === 0) {
      historyContent.appendChild(
        el("div", { className: "empty-panel" }, el("p", null, t(lang, "historyEmpty")))
      );
      return;
    }

    const trends = groupHistoryTrends(historyItems);

    const list = el(
      "ul",
      { className: "history-list" },
      ...historyItems.map((item) => {
        const series = trends.get(normalizeTarget(item.target)) || [];
        const hasTrend = series.length >= 2;
        const isConfirming = confirmingDeleteId === item.id;
        const seoBand = bandFor(item.seo);
        const geoBand = bandFor(item.geo);

        const actionArea = isConfirming
          ? el(
              "div",
              { className: "history-confirm" },
              el("span", { className: "confirm-text" }, t(lang, "historyDeleteConfirm")),
              el(
                "button",
                {
                  type: "button",
                  className: "btn btn-danger btn-sm",
                  onClick: async () => {
                    try {
                      await deleteHistory(item.id);
                      historyItems = historyItems.filter((x) => x.id !== item.id);
                      confirmingDeleteId = null;
                      announce(t(lang, "historyDeleted"));
                      renderHistoryBody();
                    } catch (err) {
                      historyError = err.message || t(lang, "historyLoadError");
                      renderHistoryBody();
                    }
                  }
                },
                t(lang, "historyConfirmYes")
              ),
              el(
                "button",
                {
                  type: "button",
                  className: "btn btn-ghost btn-sm",
                  onClick: () => {
                    confirmingDeleteId = null;
                    renderHistoryBody();
                  }
                },
                t(lang, "historyConfirmCancel")
              )
            )
          : el(
              "div",
              { className: "history-actions" },
              el(
                "a",
                {
                  className: "btn btn-secondary btn-sm",
                  href: `#/report/${encodeURIComponent(item.id)}`
                },
                t(lang, "historyOpen")
              ),
              el(
                "button",
                {
                  type: "button",
                  className: "btn btn-icon",
                  "aria-label": `${t(lang, "historyDelete")}: ${item.target}`,
                  title: t(lang, "historyDelete"),
                  onClick: () => {
                    confirmingDeleteId = item.id;
                    renderHistoryBody();
                  }
                },
                iconSvg("trash", 17)
              )
            );

        return el(
          "li",
          { className: "history-row" },
          el(
            "div",
            { className: "history-main" },
            el(
              "div",
              { className: "history-target-line" },
              el(
                "span",
                { className: `kind-pill kind-${item.targetKind}` },
                iconSvg(item.targetKind === "folder" ? "folder" : "globe", 14),
                t(lang, item.targetKind === "folder" ? "kindFolder" : "kindUrl")
              ),
              el(
                "a",
                {
                  className: "history-target-link",
                  href: `#/report/${encodeURIComponent(item.id)}`
                },
                item.target
              )
            ),
            el(
              "div",
              { className: "history-meta" },
              el("time", { datetime: item.createdAt }, formatDate(item.createdAt, lang, true)),
              el("span", { "aria-hidden": "true" }, " · "),
              el("span", null, t(lang, "findingsCount", { count: item.findings }))
            )
          ),
          el(
            "div",
            { className: "history-metrics" },
            el(
              "div",
              { className: "score-pair" },
              el(
                "span",
                { className: `score-chip band-${seoBand}` },
                el("span", { className: "score-chip-label" }, "SEO"),
                el("strong", { className: "score-chip-num", title: item.seo === null ? t(lang, "pillarNotMeasured") : null }, scoreLabel(item.seo))
              ),
              el(
                "span",
                { className: `score-chip band-${geoBand}` },
                el("span", { className: "score-chip-label" }, "GEO"),
                el("strong", { className: "score-chip-num", title: item.geo === null ? t(lang, "pillarNotMeasured") : null }, scoreLabel(item.geo))
              )
            ),
            hasTrend
              ? el(
                  "div",
                  { className: "history-trend", title: t(lang, "runsCount", { count: series.length }) },
                  renderSparklineSvg(
                    series,
                    `${item.target}: ${t(lang, "runsCount", { count: series.length })}`
                  ),
                  el("span", { className: "trend-count" }, t(lang, "runsCount", { count: series.length }))
                )
              : null
          ),
          actionArea
        );
      })
    );

    historyContent.appendChild(list);
  }

  container.appendChild(modeNav(lang, "audit"));
  container.appendChild(hero);
  container.appendChild(historySection);
  renderHistoryBody();

  let active = true;
  getHistory()
    .then((items) => {
      if (!active) return;
      historyItems = items;
      ctx.state.historyCache = items;
      renderHistoryBody();
    })
    .catch((err) => {
      if (!active) return;
      historyError = err.message || t(lang, "historyLoadError");
      renderHistoryBody();
    });

  return () => {
    active = false;
  };
}
