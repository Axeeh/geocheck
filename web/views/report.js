// Interactive Report screen (#/report/:id):
// Dual SEO + GEO gauges, clickable pillar bars, What-If simulator,
// prioritized findings with copyable snippets, Already Good checks,
// sortable Pages table/cards, Evidence panels, JSON export, and Print layout.

import { getAudit, getHistory } from "../api.js";
import { t, pickText, formatDate, formatGain } from "../i18n.js";
import {
  simulateReport,
  computeHistoryDelta,
  loadFixedKeys,
  saveFixedKeys,
  bandFor,
  maxFindingGain,
  totalFindingGain
} from "../score.js";
import { el, clear, safeHttpUrl, renderGaugeSvg, iconSvg, downloadJson } from "../dom.js";

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2, info: 3 };

function copyText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) resolve();
      else reject(new Error("Copy command rejected"));
    } catch (err) {
      reject(err);
    }
  });
}

export function renderReportView(container, reportId, ctx) {
  const { lang, navigate, state, announce } = ctx;
  clear(container);

  // Preserve UI state across language/theme toggles for the same report id.
  if (!state.reportUi || state.reportUi.id !== reportId) {
    state.reportUi = {
      id: reportId,
      tab: "improve",
      quickWins: false,
      scoreFilter: "all",
      pillarFilter: "all", // format: "all" or "seo:crawl"
      severityFilter: "all",
      effortFilter: "all",
      searchQuery: "",
      pageFilter: null,
      expandedFindings: new Set(),
      selectedPagePath: null,
      pagesSortKey: "issues",
      pagesSortDir: "desc"
    };
  }
  const ui = state.reportUi;

  let active = true;
  let report = state.reportCache && state.reportCache.id === reportId ? state.reportCache : null;
  let history = state.historyCache || [];
  let fixedSet = loadFixedKeys(reportId);

  const loadingNode = el("div", { className: "loading-panel" }, el("p", null, t(lang, "reportLoading")));
  container.appendChild(loadingNode);

  async function loadData() {
    try {
      const [auditRes, histRes] = await Promise.all([
        report ? Promise.resolve({ status: "ready", report }) : getAudit(reportId),
        history.length > 0 ? Promise.resolve(history) : getHistory().catch(() => [])
      ]);
      if (!active) return;

      if (auditRes.status === "running") {
        navigate(`#/run/${encodeURIComponent(reportId)}`, { replace: true });
        return;
      }
      report = auditRes.report;
      history = histRes;
      state.reportCache = report;
      state.historyCache = history;
      fixedSet = loadFixedKeys(report.id);
      renderAll();
    } catch (err) {
      if (!active) return;
      clear(container);
      const isNotFound = err && err.code === "not-found";
      container.appendChild(
        el(
          "section",
          { className: "error-box", role: "alert" },
          el(
            "div",
            { className: "error-box-head" },
            iconSvg("alert", 22),
            el("h1", null, t(lang, isNotFound ? "errorNotFoundTitle" : "errorInternalTitle"))
          ),
          el("p", null, isNotFound ? t(lang, "errorNotFoundBody") : err.message || t(lang, "errorInternalTitle")),
          el(
            "div",
            { className: "error-actions" },
            el("a", { className: "btn btn-primary", href: "#/" }, t(lang, "backToStartBtn"))
          )
        )
      );
    }
  }

  function renderAll() {
    clear(container);
    const sim = simulateReport(report, fixedSet);
    const histDelta = computeHistoryDelta(report, history);

    // 1. Report Header
    document.title = `${report.target} - geocheck`;
    const safeTargetUrl = report.targetKind === "url" ? safeHttpUrl(report.target) : null;
    const targetHeading = safeTargetUrl
      ? el(
          "a",
          {
            className: "report-target-link",
            href: safeTargetUrl,
            target: "_blank",
            rel: "noopener noreferrer"
          },
          report.target,
          iconSvg("external", 16)
        )
      : el("span", { className: "report-target-text" }, report.target);

    const header = el(
      "header",
      { className: "report-header" },
      el(
        "div",
        { className: "report-header-top" },
        el("a", { className: "back-link", href: "#/" }, iconSvg("arrowLeft", 16), t(lang, "reportBack")),
        el(
          "div",
          { className: "report-export-actions" },
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => downloadJson(report, `geocheck-${report.id || "report"}.json`)
            },
            iconSvg("download", 16),
            t(lang, "reportExportJson")
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => window.print()
            },
            iconSvg("print", 16),
            t(lang, "reportPrint")
          )
        )
      ),
      el(
        "div",
        { className: "report-title-row" },
        el(
          "span",
          { className: `kind-pill kind-${report.targetKind}` },
          iconSvg(report.targetKind === "folder" ? "folder" : "globe", 14),
          t(lang, report.targetKind === "folder" ? "kindFolder" : "kindUrl")
        ),
        el("h1", { className: "report-target-heading" }, targetHeading)
      ),
      el(
        "div",
        { className: "report-meta-strip" },
        el("time", { datetime: report.createdAt }, formatDate(report.createdAt, lang, true)),
        el("span", { "aria-hidden": "true" }, " · "),
        el("span", null, (report.pages || []).length === 1 ? t(lang, "reportPageAnalysedOne") : t(lang, "reportPagesAnalysed", { count: (report.pages || []).length })),
        el("span", { "aria-hidden": "true" }, " · "),
        el("span", null, t(lang, "reportDuration", { seconds: ((report.durationMs || 0) / 1000).toFixed(1) }))
      )
    );

    // 2. Notes Banner (if any)
    const notesBanner =
      Array.isArray(report.notes) && report.notes.length > 0
        ? el(
            "aside",
            { className: "notes-banner", "aria-label": t(lang, "reportNotesHeading") },
            el("strong", { className: "notes-heading" }, t(lang, "reportNotesHeading")),
            el(
              "ul",
              { className: "notes-list" },
              ...report.notes.map((n) => el("li", null, pickText(n, lang)))
            )
          )
        : null;

    // 3. What-If Simulator Bar (live region for gauges & pillar recalculation)
    const simBannerHost = el("div", { className: "sim-banner-host" });
    // 4. Dual Scoreboard Host (SEO + GEO gauges + clickable pillar bars)
    const scoreboardHost = el("section", { className: "scoreboard-grid", "aria-label": t(lang, "scoresRegion") });

    // 5. Tab bar + panels
    const tabsBar = el("div", { className: "report-tabs", role: "tablist" });
    const panelImprove = el("section", {
      id: "panel-improve",
      className: "tab-panel",
      role: "tabpanel",
      "aria-labelledby": "tab-improve"
    });
    const panelPages = el("section", {
      id: "panel-pages",
      className: "tab-panel",
      role: "tabpanel",
      "aria-labelledby": "tab-pages"
    });
    const panelEvidence = el("section", {
      id: "panel-evidence",
      className: "tab-panel",
      role: "tabpanel",
      "aria-labelledby": "tab-evidence"
    });

    const tabDefs = [
      { id: "improve", label: t(lang, "tabImprove"), count: (report.findings || []).length, panel: panelImprove },
      { id: "pages", label: t(lang, "tabPages"), count: (report.pages || []).length, panel: panelPages },
      { id: "evidence", label: t(lang, "tabEvidence"), count: null, panel: panelEvidence }
    ];

    function syncTabs() {
      clear(tabsBar);
      tabDefs.forEach((td, idx) => {
        const selected = ui.tab === td.id;
        td.panel.hidden = !selected;
        const btn = el(
          "button",
          {
            id: `tab-${td.id}`,
            type: "button",
            role: "tab",
            className: selected ? "tab-btn is-selected" : "tab-btn",
            "aria-selected": String(selected),
            "aria-controls": `panel-${td.id}`,
            tabindex: selected ? "0" : "-1",
            onClick: () => {
              ui.tab = td.id;
              syncTabs();
            },
            onKeydown: (ev) => {
              if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
                ev.preventDefault();
                const dir = ev.key === "ArrowRight" ? 1 : -1;
                const next = tabDefs[(idx + dir + tabDefs.length) % tabDefs.length];
                ui.tab = next.id;
                syncTabs();
                const nextBtn = document.getElementById(`tab-${next.id}`);
                if (nextBtn) nextBtn.focus();
              }
            }
          },
          td.label,
          td.count !== null ? el("span", { className: "tab-count" }, String(td.count)) : null
        );
        tabsBar.appendChild(btn);
      });
    }

    // A score nothing measured reads "Not measured", never 0.
    const shown = (value) => (typeof value === "number" ? String(value) : t(lang, "pillarNotMeasured"));

    // Re-render helpers for live simulation without losing focus/scroll
    function toggleFixedKey(key) {
      if (fixedSet.has(key)) fixedSet.delete(key);
      else fixedSet.add(key);
      saveFixedKeys(report.id, fixedSet);
      const updatedSim = simulateReport(report, fixedSet);
      renderSimBanner(updatedSim);
      renderScoreboard(updatedSim);
      renderImprovePanel(updatedSim);
      renderPagesPanel(updatedSim);
      announce(
        `${t(lang, "scoreSeoName")} ${shown(updatedSim.seo.simulatedValue)}, ${t(lang, "scoreGeoName")} ${shown(updatedSim.geo.simulatedValue)}`
      );
    }

    function resetSimulation() {
      fixedSet.clear();
      saveFixedKeys(report.id, fixedSet);
      const updatedSim = simulateReport(report, fixedSet);
      renderSimBanner(updatedSim);
      renderScoreboard(updatedSim);
      renderImprovePanel(updatedSim);
      renderPagesPanel(updatedSim);
      announce(t(lang, "simResetBtn"));
    }

    function markAllFixed() {
      for (const f of report.findings || []) fixedSet.add(f.key);
      saveFixedKeys(report.id, fixedSet);
      const updatedSim = simulateReport(report, fixedSet);
      renderSimBanner(updatedSim);
      renderScoreboard(updatedSim);
      renderImprovePanel(updatedSim);
      renderPagesPanel(updatedSim);
      announce(
        `${t(lang, "scoreSeoName")} ${shown(updatedSim.seo.simulatedValue)}, ${t(lang, "scoreGeoName")} ${shown(updatedSim.geo.simulatedValue)}`
      );
    }

    function renderSimBanner(currentSim) {
      clear(simBannerHost);
      if (currentSim.activeCount === 0) return;

      const seoGain = currentSim.seo.delta;
      const geoGain = currentSim.geo.delta;

      simBannerHost.appendChild(
        el(
          "div",
          { className: "sim-banner", role: "status", "aria-live": "polite" },
          el(
            "div",
            { className: "sim-banner-info" },
            el("strong", { className: "sim-banner-title" }, t(lang, "simBannerTitle")),
            el(
              "span",
              { className: "sim-banner-count" },
              t(lang, "simBannerCount", { count: currentSim.activeCount, total: currentSim.totalCount })
            )
          ),
          el(
            "div",
            { className: "sim-banner-deltas" },
            el(
              "span",
              { className: "sim-delta-pill" },
              `SEO: ${shown(currentSim.seo.originalValue)} -> `,
              el("strong", null, shown(currentSim.seo.simulatedValue)),
              seoGain > 0 ? el("span", { className: "delta-pos" }, ` (+${seoGain})`) : null
            ),
            el(
              "span",
              { className: "sim-delta-pill" },
              `GEO: ${shown(currentSim.geo.originalValue)} -> `,
              el("strong", null, shown(currentSim.geo.simulatedValue)),
              geoGain > 0 ? el("span", { className: "delta-pos" }, ` (+${geoGain})`) : null
            )
          ),
          el(
            "button",
            { type: "button", className: "btn btn-secondary btn-sm", onClick: resetSimulation },
            iconSvg("reset", 15),
            t(lang, "simResetBtn")
          )
        )
      );
    }

    function renderScoreCard(kind, scoreSim) {
      const isSim = scoreSim.simulatedValue !== scoreSim.originalValue;
      const shownBand = isSim ? scoreSim.simulatedBand : scoreSim.originalBand;
      const prevDelta = histDelta ? (kind === "seo" ? histDelta.seoDelta : histDelta.geoDelta) : null;

      let histBadge = null;
      if (histDelta !== null && prevDelta !== null) {
        const prevDateLabel = formatDate(histDelta.prevDate, lang, false);
        const cls = prevDelta > 0 ? "hist-delta is-up" : prevDelta < 0 ? "hist-delta is-down" : "hist-delta is-flat";
        const text =
          prevDelta === 0
            ? t(lang, "reportDeltaSame", { date: prevDateLabel })
            : `${prevDelta > 0 ? "+" : ""}${prevDelta} ${t(lang, "reportDeltaPrev", { date: prevDateLabel })}`;
        histBadge = el("span", { className: cls }, text);
      }

      const simReadout = isSim
        ? el(
            "p",
            { className: "score-sim-readout" },
            `${t(lang, "simCurrentLabel")} ${scoreSim.originalValue} -> `,
            el("strong", null, `${t(lang, "simSimulatedLabel")} ${scoreSim.simulatedValue}`),
            scoreSim.delta > 0 ? el("span", { className: "delta-pos" }, ` (+${scoreSim.delta})`) : null
          )
        : null;

      const pillarsList = el(
        "div",
        { className: "pillars-list" },
        ...scoreSim.pillars.map((pillar) => {
          const filterValue = `${kind}:${pillar.id}`;
          const isSelected = ui.pillarFilter === filterValue;
          const pctWeight = Math.round(pillar.weight * 100);
          const pSim = pillar.simulatedScore;
          const pChanged = pSim !== pillar.score;
          const pBand = bandFor(pSim);
          // Nothing measured this pillar or it does not apply: show that, never a 100.
          const notMeasured = pillar.measured === false;

          return el(
            "button",
            {
              type: "button",
              className: isSelected ? "pillar-row is-active" : "pillar-row",
              "aria-pressed": String(isSelected),
              onClick: () => {
                if (ui.pillarFilter === filterValue) {
                  ui.pillarFilter = "all";
                } else {
                  ui.pillarFilter = filterValue;
                  ui.scoreFilter = "all";
                  ui.quickWins = false;
                  ui.tab = "improve";
                  syncTabs();
                }
                const freshSim = simulateReport(report, fixedSet);
                renderScoreboard(freshSim);
                renderImprovePanel(freshSim);
                if (ui.pillarFilter !== "all") {
                  const targetPanel = document.getElementById("panel-improve");
                  if (targetPanel) targetPanel.scrollIntoView({ behavior: "smooth", block: "start" });
                }
              }
            },
            el(
              "div",
              { className: "pillar-top" },
              el(
                "span",
                { className: "pillar-title-group" },
                el("strong", { className: "pillar-name" }, pickText(pillar.label, lang)),
                el("span", { className: "pillar-weight" }, t(lang, "pillarWeight", { pct: pctWeight }))
              ),
              el(
                "span",
                { className: "pillar-score-group" },
                notMeasured
                  ? el("span", { className: "pillar-open-count is-clear" }, t(lang, "pillarNotMeasured"))
                  : pChanged
                  ? el(
                      "span",
                      { className: "pillar-score-sim" },
                      `${pillar.score} -> `,
                      el("strong", null, String(pSim))
                    )
                  : el("strong", { className: "pillar-score-num" }, `${pillar.score}`),
                notMeasured ? null : el(
                  "span",
                  { className: pillar.openCount > 0 ? "pillar-open-count" : "pillar-open-count is-clear" },
                  pillar.openCount === 1
                    ? t(lang, "pillarIssuesCountOne")
                    : pillar.openCount > 1
                      ? t(lang, "pillarIssuesCount", { count: pillar.openCount })
                      : t(lang, "pillarClean")
                )
              )
            ),
            el(
              "div",
              { className: "pillar-bar-track", "aria-hidden": "true" },
              !notMeasured && pChanged
                ? el("div", {
                    className: `pillar-bar-fill-sim band-${pBand}`,
                    style: `width:${pSim}%`
                  })
                : null,
              notMeasured ? null : el("div", {
                className: pChanged ? "pillar-bar-fill-orig" : `pillar-bar-fill band-${pBand}`,
                style: `width:${pillar.score}%`
              })
            ),
            el("p", { className: "pillar-desc" }, pickText(pillar.description, lang))
          );
        })
      );

      return el(
        "article",
        { className: `score-card score-card-${kind}` },
        el(
          "div",
          { className: "score-card-hero" },
          el(
            "div",
            { className: "score-gauge-wrap" },
            renderGaugeSvg({
              value: scoreSim.originalValue,
              simulatedValue: scoreSim.simulatedValue,
              band: scoreSim.originalBand,
              simulatedBand: scoreSim.simulatedBand,
              label: kind === "seo" ? t(lang, "scoreSeoName") : t(lang, "scoreGeoName"),
              notMeasuredLabel: t(lang, "pillarNotMeasured")
            })
          ),
          el(
            "div",
            { className: "score-card-copy" },
            el(
              "div",
              { className: "score-kicker-row" },
              el("h2", { className: "score-kind-title" }, t(lang, kind === "seo" ? "scoreSeoName" : "scoreGeoName")),
              el("span", { className: `band-pill band-${shownBand}` }, t(lang, `band_${shownBand}`))
            ),
            el("p", { className: "score-kind-sub" }, t(lang, kind === "seo" ? "scoreSeoDesc" : "scoreGeoDesc")),
            simReadout,
            histBadge,
            el("p", { className: "score-summary-text" }, pickText(scoreSim.summary, lang))
          )
        ),
        el(
          "div",
          { className: "pillars-section" },
          el(
            "div",
            { className: "pillars-hint-row" },
            el("span", { className: "pillars-hint" }, t(lang, "pillarFilterHint")),
            ui.pillarFilter.startsWith(`${kind}:`)
              ? el(
                  "button",
                  {
                    type: "button",
                    className: "link-btn",
                    onClick: () => {
                      ui.pillarFilter = "all";
                      const freshSim = simulateReport(report, fixedSet);
                      renderScoreboard(freshSim);
                      renderImprovePanel(freshSim);
                    }
                  },
                  t(lang, "pillarClearFilter")
                )
              : null
          ),
          pillarsList
        )
      );
    }

    function renderScoreboard(currentSim) {
      clear(scoreboardHost);
      scoreboardHost.appendChild(renderScoreCard("seo", currentSim.seo));
      scoreboardHost.appendChild(renderScoreCard("geo", currentSim.geo));
    }

    /* ------------------------------------------------------------------ */
    /* Tab 1: Where to improve + Already good                             */
    /* ------------------------------------------------------------------ */

    function getFilteredFindings() {
      const all = Array.isArray(report.findings) ? [...report.findings] : [];
      const query = ui.searchQuery.trim().toLowerCase();

      const filtered = all.filter((f) => {
        const hasSeo = Boolean(f.impact && f.impact.seo);
        const hasGeo = Boolean(f.impact && f.impact.geo);

        if (ui.quickWins && f.effort !== "quick") return false;
        if (ui.scoreFilter === "seo" && !hasSeo) return false;
        if (ui.scoreFilter === "geo" && !hasGeo) return false;
        if (ui.scoreFilter === "both" && !(hasSeo && hasGeo)) return false;

        if (ui.pillarFilter !== "all") {
          const [pKind, pId] = ui.pillarFilter.split(":");
          if (!f.impact || !f.impact[pKind] || f.impact[pKind].pillar !== pId) return false;
        }

        if (ui.severityFilter !== "all" && f.severity !== ui.severityFilter) return false;
        if (ui.effortFilter !== "all" && f.effort !== ui.effortFilter) return false;

        if (ui.pageFilter) {
          const pageMatch = (f.where || []).includes(ui.pageFilter);
          if (!pageMatch) return false;
        }

        if (query) {
          const hay = [
            pickText(f.title, lang),
            f.rule,
            f.key,
            ...(f.where || []),
            ...(f.messages || [])
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(query)) return false;
        }

        return true;
      });

      filtered.sort((a, b) => {
        const gainDiff = ui.quickWins
          ? totalFindingGain(b) - totalFindingGain(a)
          : maxFindingGain(b) - maxFindingGain(a);
        if (Math.abs(gainDiff) > 0.001) return gainDiff;
        const totalDiff = totalFindingGain(b) - totalFindingGain(a);
        if (Math.abs(totalDiff) > 0.001) return totalDiff;
        return (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
      });

      return filtered;
    }

    function renderFindingCard(finding) {
      const isFixed = fixedSet.has(finding.key);
      const isExpanded = ui.expandedFindings.has(finding.key);
      const seoImp = finding.impact && finding.impact.seo;
      const geoImp = finding.impact && finding.impact.geo;
      const safeLearnUrl = safeHttpUrl(finding.learnMore);

      const fixCheckbox = el("input", {
        type: "checkbox",
        className: "sim-checkbox",
        checked: isFixed,
        onChange: () => toggleFixedKey(finding.key)
      });

      const fixToggle = el(
        "label",
        {
          className: isFixed ? "sim-toggle is-fixed" : "sim-toggle",
          onClick: (ev) => ev.stopPropagation()
        },
        fixCheckbox,
        el("span", { className: "sim-toggle-box", "aria-hidden": "true" }, isFixed ? iconSvg("check", 14) : null),
        el("span", { className: "sim-toggle-text" }, t(lang, isFixed ? "simToggleActive" : "simToggleLabel"))
      );

      const toggleExpand = () => {
        if (ui.expandedFindings.has(finding.key)) ui.expandedFindings.delete(finding.key);
        else ui.expandedFindings.add(finding.key);
        renderImprovePanel(simulateReport(report, fixedSet));
      };

      const expandBtn = el(
        "button",
        {
          type: "button",
          className: "btn btn-ghost btn-sm finding-expand-btn",
          "aria-expanded": String(isExpanded),
          "aria-controls": `finding-body-${finding.key}`,
          onClick: toggleExpand
        },
        t(lang, isExpanded ? "findingCollapse" : "findingExpand"),
        iconSvg("chevron", 16)
      );

      let snippetBlock = null;
      if (finding.snippet && finding.snippet.code) {
        const copyBtn = el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-xs copy-btn",
            onClick: async () => {
              try {
                await copyText(finding.snippet.code);
                copyBtn.textContent = t(lang, "findingCopied");
                copyBtn.classList.add("is-copied");
                announce(t(lang, "findingCopied"));
                setTimeout(() => {
                  copyBtn.textContent = t(lang, "findingCopy");
                  copyBtn.classList.remove("is-copied");
                }, 1800);
              } catch {
                copyBtn.textContent = t(lang, "findingCopyFail");
              }
            }
          },
          t(lang, "findingCopy")
        );

        snippetBlock = el(
          "div",
          { className: "snippet-block" },
          el(
            "div",
            { className: "snippet-head" },
            el("span", { className: "snippet-label" }, `${t(lang, "findingSnippet")} (${finding.snippet.language})`),
            copyBtn
          ),
          el("pre", { className: "code-pre" }, el("code", null, finding.snippet.code))
        );
      }

      const body = el(
        "div",
        {
          id: `finding-body-${finding.key}`,
          className: "finding-body",
          hidden: !isExpanded
        },
        el(
          "div",
          { className: "finding-detail-block" },
          el("h4", null, t(lang, "findingWhy")),
          el("p", null, pickText(finding.why, lang))
        ),
        Array.isArray(finding.how) && finding.how.length > 0
          ? el(
              "div",
              { className: "finding-detail-block" },
              el("h4", null, t(lang, "findingHow")),
              el(
                "ol",
                { className: "how-steps" },
                ...finding.how.map((step) => el("li", null, pickText(step, lang)))
              )
            )
          : null,
        snippetBlock,
        Array.isArray(finding.where) && finding.where.length > 0
          ? el(
              "div",
              { className: "finding-detail-block" },
              el("h4", null, t(lang, "findingWhere")),
              el(
                "div",
                { className: "where-chips" },
                ...finding.where.map((path) =>
                  el(
                    "button",
                    {
                      type: "button",
                      className: "where-chip",
                      onClick: () => {
                        ui.selectedPagePath = path;
                        ui.tab = "pages";
                        syncTabs();
                        renderPagesPanel(simulateReport(report, fixedSet));
                      }
                    },
                    path
                  )
                )
              )
            )
          : null,
        Array.isArray(finding.messages) && finding.messages.length > 0
          ? el(
              "div",
              { className: "finding-detail-block" },
              el("h4", null, t(lang, "findingMessages")),
              el(
                "ul",
                { className: "measured-list" },
                ...finding.messages.map((m) => el("li", null, m))
              )
            )
          : null,
        el(
          "div",
          { className: "finding-foot" },
          el("span", { className: "rule-tag" }, `${t(lang, "findingRuleId")}: `, el("code", null, finding.rule)),
          safeLearnUrl
            ? el(
                "a",
                {
                  className: "learn-more-link",
                  href: safeLearnUrl,
                  target: "_blank",
                  rel: "noopener noreferrer"
                },
                t(lang, "findingLearnMore"),
                iconSvg("external", 14)
              )
            : null
        )
      );

      return el(
        "article",
        {
          className: `finding-card sev-${finding.severity}${isFixed ? " is-fixed" : ""}${isExpanded ? " is-open" : ""}`,
          dataset: { key: finding.key }
        },
        el(
          "div",
          { className: "finding-head" },
          el(
            "div",
            { className: "finding-head-main" },
            el(
              "div",
              { className: "finding-badges" },
              el("span", { className: `sev-badge sev-${finding.severity}` }, t(lang, `sev_${finding.severity}`)),
              el("span", { className: `effort-badge eff-${finding.effort}` }, t(lang, `eff_${finding.effort}`)),
              seoImp
                ? el("span", { className: "gain-badge gain-seo" }, t(lang, "impactSeo", { gain: formatGain(seoImp.gain) }))
                : null,
              geoImp
                ? el("span", { className: "gain-badge gain-geo" }, t(lang, "impactGeo", { gain: formatGain(geoImp.gain) }))
                : null,
              el(
                "span",
                { className: "scope-badge" },
                finding.where && finding.where.length === 1
                  ? t(lang, "findingPagesCountOne")
                  : finding.where && finding.where.length > 1
                    ? t(lang, "findingPagesCount", { count: finding.where.length })
                    : t(lang, "findingSiteWide")
              )
            ),
            el(
              "h3",
              { className: "finding-title" },
              el(
                "button",
                {
                  type: "button",
                  className: "finding-title-btn",
                  "aria-expanded": String(isExpanded),
                  "aria-controls": `finding-body-${finding.key}`,
                  onClick: toggleExpand
                },
                pickText(finding.title, lang)
              )
            )
          ),
          el("div", { className: "finding-head-controls" }, fixToggle, expandBtn)
        ),
        body
      );
    }

    function renderChecksSection() {
      const checks = Array.isArray(report.checks) ? report.checks : [];
      const passedCount = checks.filter((c) => c.status === "passed").length;
      const unmeasuredCount = checks.filter((c) => c.status !== "passed").length;

      // Build pillar label lookup
      const pillarLabels = { seo: new Map(), geo: new Map() };
      for (const kind of ["seo", "geo"]) {
        for (const p of report.scores[kind].pillars) {
          pillarLabels[kind].set(p.id, pickText(p.label, lang));
        }
      }

      const groups = [];
      for (const kind of ["seo", "geo"]) {
        const kindChecks = checks.filter((c) => (c.kinds || []).includes(kind));
        if (kindChecks.length === 0) continue;

        const byPillar = new Map();
        for (const chk of kindChecks) {
          const pId = (chk.pillar && chk.pillar[kind]) || "other";
          if (!byPillar.has(pId)) byPillar.set(pId, []);
          byPillar.get(pId).push(chk);
        }

        groups.push(
          el(
            "div",
            { className: "checks-kind-group" },
            el("h3", { className: "checks-kind-title" }, t(lang, kind === "seo" ? "scoreSeoName" : "scoreGeoName")),
            ...Array.from(byPillar.entries()).map(([pId, list]) =>
              el(
                "div",
                { className: "checks-pillar-group" },
                el("h4", { className: "checks-pillar-title" }, pillarLabels[kind].get(pId) || pId),
                el(
                  "ul",
                  { className: "checks-list" },
                  ...list.map((chk) =>
                    el(
                      "li",
                      { className: `check-row is-${chk.status}` },
                      el(
                        "span",
                        { className: `check-status-badge is-${chk.status}` },
                        chk.status === "passed" ? iconSvg("check", 14) : iconSvg("alert", 14),
                        t(lang, chk.status === "passed" ? "checksPassed" : "checksNotMeasured")
                      ),
                      el(
                        "div",
                        { className: "check-copy" },
                        el("span", { className: "check-title" }, pickText(chk.title, lang)),
                        chk.note ? el("p", { className: "check-note" }, chk.note) : null
                      ),
                      el("code", { className: "check-rule" }, chk.rule)
                    )
                  )
                )
              )
            )
          )
        );
      }

      return el(
        "details",
        { className: "checks-disclosure" },
        el(
          "summary",
          { className: "checks-summary" },
          el("span", { className: "checks-summary-left" }, iconSvg("chevron", 16), el("strong", null, t(lang, "checksTitle"))),
          el("span", { className: "checks-summary-meta" }, t(lang, "checksSummary", { passed: passedCount, unmeasured: unmeasuredCount }))
        ),
        el(
          "div",
          { className: "checks-body" },
          groups.length > 0 ? groups : el("p", { className: "muted-note" }, t(lang, "checksEmpty"))
        )
      );
    }

    function renderImprovePanel(currentSim) {
      clear(panelImprove);
      const allFindings = report.findings || [];
      const filtered = getFilteredFindings();

      const hasActiveFilters =
        ui.quickWins ||
        ui.scoreFilter !== "all" ||
        ui.pillarFilter !== "all" ||
        ui.severityFilter !== "all" ||
        ui.effortFilter !== "all" ||
        ui.searchQuery.trim() !== "" ||
        Boolean(ui.pageFilter);

      // Pillar select options grouped by SEO and GEO
      const pillarSelect = el(
        "select",
        {
          id: "filter-pillar",
          value: ui.pillarFilter,
          onChange: (ev) => {
            ui.pillarFilter = ev.target.value;
            const freshSim = simulateReport(report, fixedSet);
            renderScoreboard(freshSim);
            renderImprovePanel(freshSim);
          }
        },
        el("option", { value: "all", selected: ui.pillarFilter === "all" }, t(lang, "filterPillarAll")),
        el(
          "optgroup",
          { label: t(lang, "scoreSeoName") },
          ...report.scores.seo.pillars.map((p) => {
            const val = `seo:${p.id}`;
            return el("option", { value: val, selected: ui.pillarFilter === val }, pickText(p.label, lang));
          })
        ),
        el(
          "optgroup",
          { label: t(lang, "scoreGeoName") },
          ...report.scores.geo.pillars.map((p) => {
            const val = `geo:${p.id}`;
            return el("option", { value: val, selected: ui.pillarFilter === val }, pickText(p.label, lang));
          })
        )
      );

      const scoreSelect = el(
        "select",
        {
          id: "filter-score",
          value: ui.scoreFilter,
          onChange: (ev) => {
            ui.scoreFilter = ev.target.value;
            renderImprovePanel(simulateReport(report, fixedSet));
          }
        },
        el("option", { value: "all", selected: ui.scoreFilter === "all" }, t(lang, "filterScoreAll")),
        el("option", { value: "seo", selected: ui.scoreFilter === "seo" }, t(lang, "filterScoreSeo")),
        el("option", { value: "geo", selected: ui.scoreFilter === "geo" }, t(lang, "filterScoreGeo")),
        el("option", { value: "both", selected: ui.scoreFilter === "both" }, t(lang, "filterScoreBoth"))
      );

      const sevSelect = el(
        "select",
        {
          id: "filter-severity",
          value: ui.severityFilter,
          onChange: (ev) => {
            ui.severityFilter = ev.target.value;
            renderImprovePanel(simulateReport(report, fixedSet));
          }
        },
        el("option", { value: "all", selected: ui.severityFilter === "all" }, t(lang, "filterSeverityAll")),
        ...["high", "medium", "low", "info"].map((sev) =>
          el("option", { value: sev, selected: ui.severityFilter === sev }, t(lang, `sev_${sev}`))
        )
      );

      const effortSelect = el(
        "select",
        {
          id: "filter-effort",
          value: ui.effortFilter,
          onChange: (ev) => {
            ui.effortFilter = ev.target.value;
            if (ui.effortFilter !== "all" && ui.effortFilter !== "quick") ui.quickWins = false;
            renderImprovePanel(simulateReport(report, fixedSet));
          }
        },
        el("option", { value: "all", selected: ui.effortFilter === "all" }, t(lang, "filterEffortAll")),
        ...["quick", "medium", "large"].map((eff) =>
          el("option", { value: eff, selected: ui.effortFilter === eff }, t(lang, `eff_${eff}`))
        )
      );

      const searchInput = el("input", {
        id: "filter-search",
        type: "search",
        value: ui.searchQuery,
        placeholder: t(lang, "filterSearchPlaceholder"),
        onInput: (ev) => {
          ui.searchQuery = ev.target.value;
          const pos = ev.target.selectionStart;
          renderImprovePanel(simulateReport(report, fixedSet));
          const elAgain = document.getElementById("filter-search");
          if (elAgain) {
            elAgain.focus();
            if (typeof pos === "number") elAgain.setSelectionRange(pos, pos);
          }
        }
      });

      const quickWinsBtn = el(
        "button",
        {
          type: "button",
          className: ui.quickWins ? "btn btn-quickwin is-active" : "btn btn-quickwin",
          "aria-pressed": String(ui.quickWins),
          title: t(lang, "quickWinsHint"),
          onClick: () => {
            ui.quickWins = !ui.quickWins;
            if (ui.quickWins) ui.effortFilter = "all";
            renderImprovePanel(simulateReport(report, fixedSet));
          }
        },
        iconSvg("bolt", 16),
        t(lang, "quickWinsBtn")
      );

      const toolbar = el(
        "div",
        { className: "improve-toolbar" },
        el(
          "div",
          { className: "improve-toolbar-top" },
          el(
            "div",
            { className: "improve-top-left" },
            quickWinsBtn,
            ui.pageFilter
              ? el(
                  "button",
                  {
                    type: "button",
                    className: "active-filter-chip",
                    onClick: () => {
                      ui.pageFilter = null;
                      renderImprovePanel(simulateReport(report, fixedSet));
                    }
                  },
                  t(lang, "filterPageChip", { path: ui.pageFilter }),
                  " x"
                )
              : null,
            hasActiveFilters
              ? el(
                  "button",
                  {
                    type: "button",
                    className: "link-btn",
                    onClick: () => {
                      ui.quickWins = false;
                      ui.scoreFilter = "all";
                      ui.pillarFilter = "all";
                      ui.severityFilter = "all";
                      ui.effortFilter = "all";
                      ui.searchQuery = "";
                      ui.pageFilter = null;
                      const freshSim = simulateReport(report, fixedSet);
                      renderScoreboard(freshSim);
                      renderImprovePanel(freshSim);
                    }
                  },
                  t(lang, "filterResetBtn")
                )
              : null
          ),
          el(
            "div",
            { className: "improve-top-right" },
            allFindings.length > 0 && currentSim.activeCount < allFindings.length
              ? el(
                  "button",
                  { type: "button", className: "link-btn", onClick: markAllFixed },
                  t(lang, "simMarkAllBtn")
                )
              : null,
            currentSim.activeCount > 0
              ? el(
                  "button",
                  { type: "button", className: "link-btn", onClick: resetSimulation },
                  t(lang, "simResetBtn")
                )
              : null
          )
        ),
        el(
          "div",
          { className: "filters-grid" },
          el("div", { className: "filter-field" }, el("label", { for: "filter-score" }, t(lang, "filterScoreLabel")), scoreSelect),
          el("div", { className: "filter-field" }, el("label", { for: "filter-pillar" }, t(lang, "filterPillarLabel")), pillarSelect),
          el("div", { className: "filter-field" }, el("label", { for: "filter-severity" }, t(lang, "filterSeverityLabel")), sevSelect),
          el("div", { className: "filter-field" }, el("label", { for: "filter-effort" }, t(lang, "filterEffortLabel")), effortSelect),
          el("div", { className: "filter-field filter-field-search" }, el("label", { for: "filter-search" }, t(lang, "filterSearchLabel")), searchInput)
        ),
        el(
          "div",
          { className: "findings-status-row" },
          el("p", { className: "findings-count", "aria-live": "polite" }, t(lang, "findingsShown", { shown: filtered.length, total: allFindings.length })),
          el("p", { className: "sim-hint" }, t(lang, "simHint"))
        )
      );

      const findingsList =
        filtered.length > 0
          ? el("div", { className: "findings-list" }, ...filtered.map((f) => renderFindingCard(f)))
          : el(
              "div",
              { className: "empty-panel" },
              el("p", null, t(lang, allFindings.length > 0 ? "findingsEmptyFiltered" : "findingsEmptyNone"))
            );

      panelImprove.appendChild(toolbar);
      panelImprove.appendChild(findingsList);
      panelImprove.appendChild(renderChecksSection());
    }

    /* ------------------------------------------------------------------ */
    /* Tab 2: Pages (sortable table on desktop, cards on mobile)          */
    /* ------------------------------------------------------------------ */

    function renderPagesPanel() {
      clear(panelPages);
      const pages = Array.isArray(report.pages) ? [...report.pages] : [];
      const findingByKey = new Map((report.findings || []).map((f) => [f.key, f]));

      pages.sort((a, b) => {
        const dir = ui.pagesSortDir === "asc" ? 1 : -1;
        const k = ui.pagesSortKey;
        if (k === "path") return a.path.localeCompare(b.path) * dir;
        if (k === "status") return ((a.status || 0) - (b.status || 0)) * dir;
        if (k === "words") return ((a.words || 0) - (b.words || 0)) * dir;
        if (k === "seo") return ((a.seo ?? -1) - (b.seo ?? -1)) * dir;
        if (k === "geo") return ((a.geo ?? -1) - (b.geo ?? -1)) * dir;
        return ((a.findings || []).length - (b.findings || []).length) * dir;
      });

      const setSort = (key) => {
        if (ui.pagesSortKey === key) {
          ui.pagesSortDir = ui.pagesSortDir === "asc" ? "desc" : "asc";
        } else {
          ui.pagesSortKey = key;
          ui.pagesSortDir = key === "path" ? "asc" : "desc";
        }
        renderPagesPanel();
      };

      const sortIndicator = (key) => {
        if (ui.pagesSortKey !== key) return "";
        return ui.pagesSortDir === "asc" ? " ▲" : " ▼";
      };

      const headerBlock = el(
        "div",
        { className: "pages-header" },
        el("div", null, el("h2", null, t(lang, "pagesTitle")), el("p", { className: "section-sub" }, t(lang, "pagesSubtitle"))),
        el(
          "div",
          { className: "pages-sort-mobile" },
          el("label", { for: "pages-sort-select" }, t(lang, "pagesSortLabel")),
          el(
            "select",
            {
              id: "pages-sort-select",
              value: ui.pagesSortKey,
              onChange: (ev) => {
                ui.pagesSortKey = ev.target.value;
                ui.pagesSortDir = ev.target.value === "path" ? "asc" : "desc";
                renderPagesPanel();
              }
            },
            el("option", { value: "issues", selected: ui.pagesSortKey === "issues" }, t(lang, "pagesColIssues")),
            el("option", { value: "seo", selected: ui.pagesSortKey === "seo" }, t(lang, "pagesColSeo")),
            el("option", { value: "geo", selected: ui.pagesSortKey === "geo" }, t(lang, "pagesColGeo")),
            el("option", { value: "words", selected: ui.pagesSortKey === "words" }, t(lang, "pagesColWords")),
            el("option", { value: "status", selected: ui.pagesSortKey === "status" }, t(lang, "pagesColStatus")),
            el("option", { value: "path", selected: ui.pagesSortKey === "path" }, t(lang, "pagesColPath"))
          )
        )
      );

      const renderPageDetail = (page) => {
        const pageFindings = (page.findings || []).map((k) => findingByKey.get(k)).filter(Boolean);
        const safeUrl = safeHttpUrl(page.url);

        return el(
          "div",
          { className: "page-detail-drawer" },
          el(
            "div",
            { className: "page-detail-meta" },
            safeUrl
              ? el(
                  "a",
                  { href: safeUrl, target: "_blank", rel: "noopener noreferrer", className: "page-url-link" },
                  page.url,
                  iconSvg("external", 14)
                )
              : el("span", { className: "page-url-text" }, page.url),
            el(
              "div",
              { className: "page-detail-tags" },
              page.inSitemap !== undefined
                ? el("span", { className: "meta-pill" }, t(lang, page.inSitemap ? "pagesInSitemap" : "pagesNotInSitemap"))
                : null,
              el(
                "span",
                { className: "meta-pill" },
                `${t(lang, "pagesJsonLd")}: ${(page.jsonldTypes && page.jsonldTypes.length > 0) ? page.jsonldTypes.join(", ") : t(lang, "pagesNone")}`
              ),
              el("span", { className: "meta-pill" }, `${t(lang, "pagesAnswerBlocks")}: ${page.answerBlocks ?? 0}`),
              el("span", { className: "meta-pill" }, `${t(lang, "pagesQuestionHeadings")}: ${page.questionHeadings ?? 0}`)
            )
          ),
          el(
            "div",
            { className: "page-detail-findings" },
            el(
              "div",
              { className: "page-detail-findings-head" },
              el("h4", null, t(lang, "pagesFindingsTitle")),
              pageFindings.length > 0
                ? el(
                    "button",
                    {
                      type: "button",
                      className: "link-btn",
                      onClick: () => {
                        ui.pageFilter = page.path;
                        ui.tab = "improve";
                        syncTabs();
                        renderImprovePanel(simulateReport(report, fixedSet));
                      }
                    },
                    t(lang, "pagesFilterInImprove")
                  )
                : null
            ),
            pageFindings.length > 0
              ? el(
                  "ul",
                  { className: "page-findings-list" },
                  ...pageFindings.map((f) => {
                    const isFixed = fixedSet.has(f.key);
                    return el(
                      "li",
                      { className: isFixed ? "page-finding-item is-fixed" : "page-finding-item" },
                      el("span", { className: `sev-badge sev-${f.severity}` }, t(lang, `sev_${f.severity}`)),
                      el("span", { className: "page-finding-title" }, pickText(f.title, lang)),
                      el(
                        "label",
                        { className: isFixed ? "sim-toggle sim-toggle-sm is-fixed" : "sim-toggle sim-toggle-sm" },
                        el("input", {
                          type: "checkbox",
                          className: "sim-checkbox",
                          checked: isFixed,
                          onChange: () => toggleFixedKey(f.key)
                        }),
                        el("span", { className: "sim-toggle-box", "aria-hidden": "true" }, isFixed ? iconSvg("check", 13) : null),
                        el("span", { className: "sim-toggle-text" }, t(lang, isFixed ? "simToggleActive" : "simToggleLabel"))
                      )
                    );
                  })
                )
              : el("p", { className: "muted-note" }, t(lang, "pagesNoFindings"))
          )
        );
      };

      // Responsive table (styled as stacked cards on narrow screens via CSS)
      const tableHead = el(
        "thead",
        null,
        el(
          "tr",
          null,
          el("th", { scope: "col" }, el("button", { type: "button", className: "th-sort", onClick: () => setSort("path") }, t(lang, "pagesColPath") + sortIndicator("path"))),
          el("th", { scope: "col" }, el("button", { type: "button", className: "th-sort", onClick: () => setSort("status") }, t(lang, "pagesColStatus") + sortIndicator("status"))),
          el("th", { scope: "col" }, el("button", { type: "button", className: "th-sort", onClick: () => setSort("words") }, t(lang, "pagesColWords") + sortIndicator("words"))),
          el("th", { scope: "col" }, el("button", { type: "button", className: "th-sort", onClick: () => setSort("seo") }, t(lang, "pagesColSeo") + sortIndicator("seo"))),
          el("th", { scope: "col" }, el("button", { type: "button", className: "th-sort", onClick: () => setSort("geo") }, t(lang, "pagesColGeo") + sortIndicator("geo"))),
          el("th", { scope: "col" }, el("button", { type: "button", className: "th-sort", onClick: () => setSort("issues") }, t(lang, "pagesColIssues") + sortIndicator("issues")))
        )
      );

      const tbody = el("tbody");
      for (const page of pages) {
        const isSelected = ui.selectedPagePath === page.path;
        const issueCount = (page.findings || []).length;
        const togglePage = () => {
          ui.selectedPagePath = isSelected ? null : page.path;
          renderPagesPanel();
        };

        const row = el(
          "tr",
          {
            className: `page-row${isSelected ? " is-selected" : ""}${!page.ok ? " is-failed" : ""}`,
            onClick: togglePage
          },
          el(
            "td",
            { dataset: { label: t(lang, "pagesColPath") } },
            el(
              "button",
              {
                type: "button",
                className: "page-path-btn",
                "aria-expanded": String(isSelected),
                onClick: (ev) => {
                  ev.stopPropagation();
                  togglePage();
                }
              },
              el("code", { className: "page-path-code" }, page.path),
              el("span", { className: "page-title-sub" }, page.ok ? (page.title || t(lang, "pagesNoTitle")) : t(lang, "pagesNotLoaded"))
            )
          ),
          el(
            "td",
            { dataset: { label: t(lang, "pagesColStatus") } },
            el("span", { className: page.ok ? "status-pill is-ok" : "status-pill is-err" }, String(page.status || 0))
          ),
          el("td", { className: "num-cell", dataset: { label: t(lang, "pagesColWords") } }, page.ok ? String(page.words) : "-"),
          el(
            "td",
            { className: "num-cell", dataset: { label: t(lang, "pagesColSeo") } },
            page.seo !== null && page.seo !== undefined
              ? el("span", { className: `mini-score band-${bandFor(page.seo)}` }, String(page.seo))
              : "-"
          ),
          el(
            "td",
            { className: "num-cell", dataset: { label: t(lang, "pagesColGeo") } },
            page.geo !== null && page.geo !== undefined
              ? el("span", { className: `mini-score band-${bandFor(page.geo)}` }, String(page.geo))
              : "-"
          ),
          el(
            "td",
            { className: "num-cell", dataset: { label: t(lang, "pagesColIssues") } },
            el("span", { className: issueCount > 0 ? "issues-pill has-issues" : "issues-pill" }, String(issueCount))
          )
        );

        tbody.appendChild(row);
        if (isSelected) {
          tbody.appendChild(
            el("tr", { className: "page-detail-row" }, el("td", { colspan: "6" }, renderPageDetail(page)))
          );
        }
      }

      panelPages.appendChild(headerBlock);
      panelPages.appendChild(el("div", { className: "table-wrap" }, el("table", { className: "pages-table" }, tableHead, tbody)));
    }

    /* ------------------------------------------------------------------ */
    /* Tab 3: Evidence (from report.audit.site)                           */
    /* ------------------------------------------------------------------ */

    function renderEvidencePanel() {
      clear(panelEvidence);
      const site = (report.audit && report.audit.site) || {};
      const bots = Array.isArray(site.bots) ? site.bots : [];

      panelEvidence.appendChild(
        el(
          "div",
          { className: "evidence-header" },
          el("h2", null, t(lang, "evidenceTitle")),
          el("p", { className: "section-sub" }, t(lang, "evidenceDisclaimer"))
        )
      );

      // 1. AI & Search Crawler Access (strictly separated into search, training, user)
      const botGroups = ["search", "training", "user"].map((kind) => {
        const list = bots.filter((b) => b.kind === kind);
        return el(
          "div",
          { className: "bot-group-card" },
          el("h4", { className: "bot-group-title" }, t(lang, `botKind_${kind}`)),
          el("p", { className: "bot-group-desc" }, t(lang, `botKind_${kind}Desc`)),
          el(
            "table",
            { className: "bot-table" },
            el(
              "thead",
              null,
              el(
                "tr",
                null,
                el("th", { scope: "col" }, t(lang, "botColName")),
                el("th", { scope: "col" }, t(lang, "botColStatus")),
                el("th", { scope: "col", className: "col-bot-group" }, t(lang, "botColGroup"))
              )
            ),
            el(
              "tbody",
              null,
              ...list.map((b) =>
                el(
                  "tr",
                  null,
                  el("th", { scope: "row" }, el("code", null, b.name)),
                  el(
                    "td",
                    null,
                    el("span", { className: `bot-status is-${b.status}` }, t(lang, `botStatus_${b.status}`))
                  ),
                  el("td", { className: "col-bot-group" }, el("code", null, b.group || "*"))
                )
              )
            )
          )
        );
      });

      panelEvidence.appendChild(
        el(
          "section",
          { className: "evidence-block", "aria-labelledby": "ev-bots-h" },
          el("h3", { id: "ev-bots-h" }, t(lang, "evidenceBotsTitle")),
          el(
            "div",
            { className: "callout-info" },
            el("strong", null, t(lang, "evidenceBotsCalloutTitle")),
            el("p", null, t(lang, "evidenceBotsCalloutBody"))
          ),
          el("div", { className: "bot-groups-grid" }, ...botGroups)
        )
      );

      // 2. robots.txt + llms.txt side-by-side
      const robots = site.robots || {};
      const llms = site.llmsTxt || {};
      // Same rule as llmsMeasured in src/checks.ts: a wall or an error is not "absent".
      const llmsKnown = !llms.blocked && (llms.present || [200, 404, 410].includes(llms.status));
      const llmsLabel =
        !llmsKnown
          ? t(lang, "evidenceLlmsUnknown")
          : llms.present
            ? t(lang, "evidenceLlmsPresent")
            : t(lang, "evidenceLlmsAbsent");
      const llmsClass = !llmsKnown ? "is-unknown" : llms.present ? "is-allowed" : "is-muted";

      panelEvidence.appendChild(
        el(
          "div",
          { className: "evidence-two-col" },
          el(
            "section",
            { className: "evidence-card", "aria-labelledby": "ev-robots-h" },
            el("h3", { id: "ev-robots-h" }, t(lang, "evidenceRobotsTitle")),
            el(
              "dl",
              { className: "kv-list" },
              el("dt", null, t(lang, "evidenceRobotsStatus")),
              el("dd", null, robots.note ? `${robots.status ?? 0} (${robots.note})` : String(robots.status ?? 0)),
              el("dt", null, t(lang, "evidenceRobotsSitemaps")),
              el(
                "dd",
                null,
                Array.isArray(robots.sitemaps) && robots.sitemaps.length > 0
                  ? robots.sitemaps.join(", ")
                  : t(lang, "pagesNone")
              )
            ),
            robots.raw
              ? el("pre", { className: "code-pre robots-pre" }, el("code", null, robots.raw))
              : el("p", { className: "muted-note" }, t(lang, "evidenceRobotsEmpty"))
          ),
          el(
            "section",
            { className: "evidence-card", "aria-labelledby": "ev-llms-h" },
            el("h3", { id: "ev-llms-h" }, t(lang, "evidenceLlmsTitle")),
            el(
              "div",
              { className: "llms-status-row" },
              el("span", { className: `bot-status ${llmsClass}` }, llmsLabel),
              llms.status ? el("span", { className: "muted-inline" }, `HTTP ${llms.status}`) : null
            ),
            el("p", { className: "muted-note" }, t(lang, "evidenceLlmsNote")),
            // Sitemap & Coverage inside this column for balanced density
            el("hr", { className: "card-divider" }),
            el("h3", null, t(lang, "evidenceSitemapTitle")),
            renderSitemapCoverage(site)
          )
        )
      );

      // 3. NAP + Answer-block stats + PageSpeed
      const nap = site.nap || { phonesInLinks: [], phonesInJsonLd: [], emails: [], whatsapp: false };
      const phonesLinks = nap.phonesInLinks || [];
      const phonesJsonLd = nap.phonesInJsonLd || [];
      const hasPhoneBoth = phonesLinks.length > 0 && phonesJsonLd.length > 0;
      // Follow the engine's verdict: it matches national and international forms of a number.
      const phoneMismatch =
        hasPhoneBoth && (report.findings || []).some((f) => f.rule === "phone-mismatch");

      const geoStats = site.geo || { questionHeadings: 0, answerBlocks: 0, nearAnswerBlocks: 0, blocksMeasured: 0 };

      panelEvidence.appendChild(
        el(
          "div",
          { className: "evidence-two-col" },
          el(
            "section",
            { className: "evidence-card", "aria-labelledby": "ev-nap-h" },
            el("h3", { id: "ev-nap-h" }, t(lang, "evidenceNapTitle")),
            hasPhoneBoth
              ? el(
                  "p",
                  { className: phoneMismatch ? "nap-alert is-mismatch" : "nap-alert is-match" },
                  t(lang, phoneMismatch ? "evidenceNapMismatch" : "evidenceNapMatch")
                )
              : null,
            el(
              "dl",
              { className: "kv-list" },
              el("dt", null, t(lang, "evidencePhonesLinks")),
              el("dd", null, phonesLinks.length > 0 ? phonesLinks.join(", ") : t(lang, "pagesNone")),
              el("dt", null, t(lang, "evidencePhonesJsonLd")),
              el("dd", null, phonesJsonLd.length > 0 ? phonesJsonLd.join(", ") : t(lang, "pagesNone")),
              el("dt", null, t(lang, "evidenceEmails")),
              el("dd", null, (nap.emails || []).length > 0 ? nap.emails.join(", ") : t(lang, "pagesNone")),
              el("dt", null, t(lang, "evidenceWhatsapp")),
              el("dd", null, t(lang, nap.whatsapp ? "evidenceYes" : "evidenceNo"))
            )
          ),
          el(
            "section",
            { className: "evidence-card", "aria-labelledby": "ev-geo-h" },
            el("h3", { id: "ev-geo-h" }, t(lang, "evidenceGeoTitle")),
            el(
              "div",
              { className: "stat-grid" },
              el("div", { className: "stat-box" }, el("strong", null, String(geoStats.questionHeadings ?? 0)), el("span", null, t(lang, "evidenceQuestionHeadings"))),
              el("div", { className: "stat-box" }, el("strong", null, String(geoStats.answerBlocks ?? 0)), el("span", null, t(lang, "evidenceAnswerBlocks"))),
              el("div", { className: "stat-box" }, el("strong", null, String(geoStats.nearAnswerBlocks ?? 0)), el("span", null, t(lang, "evidenceNearBlocks"))),
              el("div", { className: "stat-box" }, el("strong", null, String(geoStats.blocksMeasured ?? 0)), el("span", null, t(lang, "evidenceBlocksMeasured")))
            ),
            el("p", { className: "muted-note" }, t(lang, "evidenceGeoNote"))
          )
        )
      );

      // 4. PageSpeed panel
      panelEvidence.appendChild(renderPageSpeedCard(site.pageSpeed));
    }

    function renderSitemapCoverage(site) {
      const cov = site.coverage || {};
      const sm = site.sitemap || {};
      const home = site.home || {};
      const limited = Boolean(cov.truncated || cov.sitemapTruncated);

      const redirects = site.redirects;
      const redirectLines = [];
      if (redirects && Array.isArray(redirects.http) && redirects.http.length > 0) {
        redirectLines.push(redirects.http.map((h) => `${h.status} ${h.url}`).join(" -> "));
      }
      if (redirects && Array.isArray(redirects.alt) && redirects.alt.length > 0) {
        redirectLines.push(redirects.alt.map((h) => `${h.status} ${h.url}`).join(" -> "));
      }

      return el(
        "div",
        { className: "coverage-block" },
        limited ? el("p", { className: "notice" }, t(lang, "evidenceTruncated")) : null,
        el(
          "dl",
          { className: "kv-list" },
          el("dt", null, t(lang, "evidenceHomeTitle")),
          el("dd", null, `HTTP ${home.status ?? 0}, ${home.ms ?? 0} ms, ${home.kb ?? 0} KB`),
          el("dt", null, t(lang, "evidenceDiscovered")),
          el("dd", null, String(cov.discovered ?? (report.pages || []).length)),
          el("dt", null, t(lang, "evidenceAudited")),
          el("dd", null, String(cov.audited ?? (report.pages || []).length)),
          el("dt", null, t(lang, "evidenceSitemapUrls")),
          el("dd", null, String(sm.count ?? 0)),
          el("dt", null, t(lang, "evidenceSitemapChecked")),
          el("dd", null, String(cov.sitemapChecked ?? 0))
        ),
        el(
          "p",
          { className: "muted-note" },
          t(lang, sm.crawled ? "evidenceDiscoveryCrawl" : "evidenceDiscoverySitemap")
        ),
        redirectLines.length > 0
          ? el(
              "div",
              { className: "redirects-list" },
              el("strong", null, t(lang, "evidenceRedirects")),
              ...redirectLines.map((line) => el("p", { className: "redirect-chain" }, line))
            )
          : null
      );
    }

    function renderPageSpeedCard(ps) {
      const card = el("section", { className: "evidence-card", "aria-labelledby": "ev-ps-h" }, el("h3", { id: "ev-ps-h" }, t(lang, "evidencePageSpeedTitle")));
      if (!ps) {
        card.appendChild(el("p", { className: "muted-note" }, t(lang, "evidencePageSpeedNotRun")));
        return card;
      }
      if (ps.error) {
        card.appendChild(el("p", { className: "notice" }, ps.error));
        return card;
      }
      card.appendChild(
        el(
          "div",
          { className: "stat-grid stat-grid-ps" },
          ps.performance !== undefined
            ? el("div", { className: "stat-box" }, el("strong", null, `${ps.performance}/100`), el("span", null, t(lang, "evidencePsPerf")))
            : null,
          ps.seo !== undefined
            ? el("div", { className: "stat-box" }, el("strong", null, `${ps.seo}/100`), el("span", null, t(lang, "evidencePsSeo")))
            : null,
          ps.accessibility !== undefined
            ? el("div", { className: "stat-box" }, el("strong", null, `${ps.accessibility}/100`), el("span", null, t(lang, "evidencePsA11y")))
            : null,
          ps.lcp ? el("div", { className: "stat-box" }, el("strong", null, ps.lcp), el("span", null, "LCP")) : null,
          ps.cls ? el("div", { className: "stat-box" }, el("strong", null, ps.cls), el("span", null, "CLS")) : null,
          ps.tbt ? el("div", { className: "stat-box" }, el("strong", null, ps.tbt), el("span", null, "TBT")) : null
        )
      );
      return card;
    }

    // Mount everything
    container.appendChild(header);
    if (notesBanner) container.appendChild(notesBanner);
    container.appendChild(simBannerHost);
    container.appendChild(scoreboardHost);
    if (safeTargetUrl) {
      container.appendChild(
        el(
          "p",
          { className: "visibility-callout" },
          t(lang, "visCalloutText"),
          " ",
          el("a", { href: `#/visibility?domain=${encodeURIComponent(new URL(safeTargetUrl).hostname)}` }, t(lang, "visCalloutLink"))
        )
      );
    }
    container.appendChild(tabsBar);
    container.appendChild(panelImprove);
    container.appendChild(panelPages);
    container.appendChild(panelEvidence);

    renderSimBanner(sim);
    renderScoreboard(sim);
    syncTabs();
    renderImprovePanel(sim);
    renderPagesPanel();
    renderEvidencePanel();
  }

  loadData();

  return () => {
    active = false;
  };
}
