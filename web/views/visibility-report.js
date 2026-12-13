// One AI visibility measurement (#/visibility/report/:id).
// API engines and coding agents are always shown apart: their rates are never pooled.

import { engineName, getMeasurement, resumeMeasurement } from "../visibility-api.js";
import { configToForm } from "../visibility-config.js";
import { saveDraft } from "../visibility-draft.js";
import { formatDate, formatPct, t } from "../i18n.js";
import { el, clear, downloadJson, iconSvg, safeHttpUrl } from "../dom.js";

const LOW_SAMPLE = 30;
const TREND_POINTS = 12;
const TOP_DOMAINS = 10;
const METRICS = [
  { key: "mentionRate", title: "visMetricNamed", hint: "visMetricNamedHint" },
  { key: "citationRate", title: "visMetricCited", hint: "visMetricCitedHint" },
  { key: "sourceRate", title: "visMetricSourced", hint: "visMetricSourcedHint" }
];
const KINDS = ["discovery", "control", "brand"];

const pctAt = (rate) => `${Math.round(rate * 1000) / 10}%`;
const channelKey = (channel) => (channel === "cli" ? "visChannelCli" : "visChannelApi");

export function renderVisibilityReportView(container, id, ctx) {
  const { lang, navigate, state } = ctx;
  clear(container);
  container.appendChild(el("div", { className: "loading-panel", role: "status" }, t(lang, "visReportLoading")));
  let active = true;

  getMeasurement(id)
    .then((result) => {
      if (!active) return;
      if (result.status === "running") {
        navigate(`#/visibility/run/${encodeURIComponent(id)}`, { replace: true });
        return;
      }
      clear(container);
      draw(result.run);
    })
    .catch((err) => {
      if (!active) return;
      const missing = err.code === "not-found";
      clear(container);
      container.appendChild(
        el(
          "div",
          { className: "error-box", role: "alert" },
          el("div", { className: "error-box-head" }, iconSvg("alert", 22), el("h1", null, t(lang, missing ? "visErrorNotFound" : "visErrorInternal"))),
          missing ? el("p", null, t(lang, "visErrorNotFoundBody")) : el("p", { className: "error-detail" }, err.message),
          el("div", { className: "error-actions" }, el("a", { className: "btn btn-primary", href: "#/visibility" }, t(lang, "visBack")))
        )
      );
    });

  function draw(run) {
    const { report, channels } = run;
    document.title = `${report.brand} - ${t(lang, "modeVisibility")} - ${t(lang, "appName")}`;
    container.append(
      header(run),
      ...[partialNotice(run), ...channels.map((view) => channelSection(view, run)), changeSection(run), answersSection(run), notesSection(run)].filter(Boolean)
    );
  }

  /* Header */

  function header(run) {
    const { report } = run;
    const site = safeHttpUrl(`https://${report.domain}`);
    const questions = report.prompts.length === 1 ? t(lang, "visQuestionsCountOne") : t(lang, "visQuestionsCount", { count: report.prompts.length });
    const asked = report.runs === 1 ? t(lang, "visRunsMetaOne") : t(lang, "visRunsMeta", { count: report.runs });
    const repeat = () => {
      state.visibilityDraft = { form: configToForm(run.config), base: run.config, engines: report.engines.map((e) => e.id), runs: report.runs };
      saveDraft(state.visibilityDraft);
      navigate("#/visibility");
    };
    return el(
      "header",
      { className: "report-header" },
      el(
        "div",
        { className: "report-header-top" },
        el("a", { className: "back-link", href: "#/visibility" }, iconSvg("arrowLeft", 16), t(lang, "visBack")),
        el(
          "div",
          { className: "report-export-actions" },
          run.config ? el("button", { type: "button", className: "btn btn-primary btn-sm", onClick: repeat }, iconSvg("reset", 16), t(lang, "visRepeat")) : null,
          el(
            "button",
            { type: "button", className: "btn btn-secondary btn-sm", onClick: () => downloadJson(report, `geocheck-visibility-${report.domain}-${report.createdAt.slice(0, 10)}.json`) },
            iconSvg("download", 16),
            t(lang, "reportExportJson")
          ),
          el("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => window.print() }, iconSvg("print", 16), t(lang, "reportPrint"))
        )
      ),
      el("h1", { className: "report-target-heading" }, report.brand),
      el(
        "p",
        { className: "vis-meta" },
        site ? el("a", { href: site, target: "_blank", rel: "noopener noreferrer" }, report.domain) : report.domain,
        " · ",
        el("time", { datetime: report.createdAt }, formatDate(report.createdAt, lang, true)),
        ` · ${questions}, ${asked} · `,
        report.engines.map((e) => `${engineName(e.id)} (${e.actualModels?.join(", ") || e.model})`).join(", ")
      )
    );
  }

  function partialNotice(run) {
    const { counts } = run.report;
    if (!counts || counts.completed >= counts.planned) return null;
    const broken = counts.failed + counts.pending;
    const error = el("p", { className: "field-error", role: "alert", hidden: true });
    const actions = el("div", { className: "vis-confirm-actions" });
    const start = async (ev) => {
      ev.target.disabled = true;
      try {
        await resumeMeasurement(run.id, run.resumable);
        if (active) navigate(`#/visibility/run/${encodeURIComponent(run.id)}`);
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
        ask();
      }
    };
    const ask = () => {
      clear(actions);
      actions.append(el("button", { type: "button", className: "btn btn-secondary", onClick: confirm }, t(lang, "visResume", { count: run.resumable })));
    };
    const confirm = () => {
      clear(actions);
      error.hidden = true;
      const go = el("button", { type: "button", className: "btn btn-primary", onClick: start }, t(lang, "visResumeStart"));
      actions.append(
        el("p", null, t(lang, "visResumeConfirm", { count: run.resumable }), run.resumableMaxRequests > run.resumable ? ` ${t(lang, "visConfirmMax", { max: run.resumableMaxRequests })}` : ""),
        go,
        el("button", { type: "button", className: "btn btn-ghost", onClick: ask }, t(lang, "historyConfirmCancel"))
      );
      go.focus();
    };
    if (run.resumable) ask();
    return el(
      "section",
      { className: "vis-notice" },
      el("h2", null, t(lang, "visPartialTitle", { done: counts.completed, total: counts.planned })),
      el("p", null, t(lang, "visPartialBody"), broken ? ` ${t(lang, "visPartialFailed", { count: broken })}` : ""),
      run.resumable ? actions : null,
      error
    );
  }

  /* One channel */

  function channelSection(view, run) {
    const { report, channels } = run;
    const { metrics } = view;
    const named = metrics.mentionRate;
    // Agents are always called agents: their answers are not what a customer sees.
    const who = view.channel === "cli" ? "cli" : channels.length > 1 ? "api" : "ai";
    const headline = !named
      ? `${t(lang, channelKey(view.channel))}: ${t(lang, "visHeadlineNone").toLocaleLowerCase(lang)}`
      : t(lang, `${named.hits ? "visHeadline" : "visHeadlineNever"}_${who}`, { brand: report.brand, hits: named.hits, n: named.n });
    const extra = [
      metrics.avgPosition != null && view.named.length > 1 ? t(lang, "visPosition", { value: number(metrics.avgPosition) }) : null,
      metrics.shareOfVoice != null && view.named.length > 1 ? t(lang, "visShareOfVoice", { value: formatPct(metrics.shareOfVoice) }) : null
    ].filter(Boolean);
    return el(
      "section",
      { className: "vis-channel", "aria-labelledby": `vis-${view.channel}` },
      el("h2", { id: `vis-${view.channel}`, className: "vis-headline" }, headline),
      el("p", { className: "section-sub" }, t(lang, view.scope === "discovery" ? "visScopeDiscovery" : "visScopeAll")),
      el("div", { className: "vis-metrics" }, ...METRICS.map((m) => metricRow(m, metrics[m.key]))),
      named && named.n < LOW_SAMPLE ? el("p", { className: "vis-low-sample" }, t(lang, "visLowSample", { n: named.n })) : null,
      extra.length ? el("p", { className: "vis-extra" }, extra.join(" ")) : null,
      el("div", { className: "vis-columns" }, namedPanel(view), domainsPanel(view)),
      view.engines.length > 1 ? enginePanel(view) : null,
      kindPanel(view),
      trendPanel(view, run)
    );
  }

  const number = (value) => new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(value);

  function metricRow({ title, hint }, rate) {
    return el(
      "div",
      { className: "vis-metric" },
      el("div", null, el("h3", null, t(lang, title)), el("p", { className: "field-hint" }, t(lang, hint))),
      rate
        ? el(
            "div",
            { className: "vis-metric-data" },
            el("p", { className: "vis-metric-value" }, el("strong", null, formatPct(rate.value)), ` ${t(lang, "visOfAnswers", { hits: rate.hits, n: rate.n })}`),
            intervalTrack(rate),
            el("p", { className: "field-hint" }, t(lang, "visRange", { low: formatPct(rate.low), high: formatPct(rate.high) }))
          )
        : el("p", { className: "muted-note" }, t(lang, "visNotMeasured"))
    );
  }

  /** 0-100% track with the likely range shaded and the measured value as a dot. The numbers are in the text beside it. */
  function intervalTrack(rate) {
    const range = el("span", { className: "vis-track-range" });
    range.style.left = pctAt(rate.low);
    range.style.width = pctAt(rate.high - rate.low);
    const dot = el("span", { className: "vis-track-dot" });
    dot.style.left = pctAt(rate.value);
    return el("div", { className: "vis-track", "aria-hidden": "true" }, range, dot);
  }

  const panel = (titleKey, hintKey, ...children) =>
    el("section", { className: "vis-panel" }, el("h3", null, t(lang, titleKey)), hintKey ? el("p", { className: "section-sub" }, t(lang, hintKey)) : null, ...children);

  function namedPanel(view) {
    if (!view.named.length) return null;
    return panel(
      "visNamedTitle",
      view.named.length > 1 ? "visNamedHint" : "visNamedOnlyYou",
      el("ol", { className: "vis-bars" }, ...view.named.map((row) => barRow(row.name, row.rate, formatPct(row.rate), row.you ? "you" : null)))
    );
  }

  function domainsPanel(view) {
    if (!view.topDomains) return null;
    if (!view.topDomains.length) return panel("visDomainsTitle", null, el("p", { className: "muted-note" }, t(lang, "visDomainsEmpty")));
    return panel(
      "visDomainsTitle",
      "visDomainsHint",
      el(
        "ol",
        { className: "vis-bars" },
        ...view.topDomains
          .slice(0, TOP_DOMAINS)
          .map((d) => barRow(d.domain, d.answers / Math.max(1, view.answers), d.answers === 1 ? t(lang, "visAnswersCountOne") : t(lang, "visAnswersCount", { count: d.answers }), d.owner))
      )
    );
  }

  function barRow(name, rate, value, owner) {
    const bar = el("span", { className: "vis-bar-fill" });
    bar.style.width = pctAt(rate);
    const tag = owner === "you" ? "visOwnerYou" : owner === "competitor" ? "visOwnerCompetitor" : null;
    return el(
      "li",
      { className: owner === "you" ? "is-you" : null },
      el("span", { className: "vis-bar-name" }, name, tag ? el("span", { className: "vis-owner" }, ` (${t(lang, tag)})`) : null),
      el("span", { className: "vis-bar-value" }, value),
      el("span", { className: "vis-bar", "aria-hidden": "true" }, bar)
    );
  }

  const rateCell = (rate) => el("td", null, rate ? `${formatPct(rate.value)}` : "–", rate ? el("span", { className: "vis-cell-n" }, ` ${rate.hits}/${rate.n}`) : null);

  function table(firstKey, rows, withPosition) {
    const head = [firstKey, "visMetricNamed", "visMetricCited", ...(withPosition ? ["visColPosition"] : [])];
    return el(
      "table",
      { className: "vis-table" },
      el("thead", null, el("tr", null, ...head.map((key) => el("th", { scope: "col" }, t(lang, key))))),
      el(
        "tbody",
        null,
        ...rows.map(([name, m]) =>
          el(
            "tr",
            null,
            el("th", { scope: "row" }, name),
            rateCell(m.mentionRate),
            rateCell(m.citationRate),
            withPosition ? el("td", null, m.avgPosition == null ? "–" : number(m.avgPosition)) : null
          )
        )
      )
    );
  }

  function enginePanel(view) {
    const rows = view.engines.filter((id) => view.byEngine[id]).map((id) => [engineName(id), view.byEngine[id]]);
    return panel("visByEngine", null, table("visColEngine", rows, view.named.length > 1));
  }

  function kindPanel(view) {
    const rows = KINDS.filter((kind) => view.byKind?.[kind]).map((kind) => [t(lang, `visKind_${kind}`), view.byKind[kind]]);
    return rows.length > 1 ? panel("visKindTitle", "visKindHint", table("visColKind", rows, false)) : null;
  }

  function trendPanel(view, run) {
    const signature = (engines) => [...engines].sort().join();
    const points = run.trend
      .flatMap((entry) => {
        const c = entry.channels.find((x) => x.channel === view.channel && x.scope === view.scope && signature(x.engines) === signature(view.engines));
        return c?.mentionRate ? [{ id: entry.id, createdAt: entry.createdAt, partial: entry.partial, rate: c.mentionRate }] : [];
      })
      .slice(-TREND_POINTS);
    if (points.length < 2) return null;
    const plot = el(
      "ol",
      { className: "vis-trend" },
      ...points.map(({ id: pointId, createdAt, partial, rate }) => {
        const whisker = el("span", { className: "vis-trend-range" });
        whisker.style.bottom = pctAt(rate.low);
        whisker.style.height = pctAt(rate.high - rate.low);
        const dot = el("span", { className: partial ? "vis-trend-dot is-partial" : "vis-trend-dot" });
        dot.style.bottom = pctAt(rate.value);
        const date = formatDate(createdAt, lang);
        const label = t(lang, "visTrendPoint", { date, value: formatPct(rate.value), low: formatPct(rate.low), high: formatPct(rate.high) }) + (partial ? `, ${t(lang, "visPartialTag").toLocaleLowerCase(lang)}` : "");
        return el(
          "li",
          null,
          el(
            "a",
            { href: `#/visibility/report/${encodeURIComponent(pointId)}`, "aria-label": label, title: label, "aria-current": pointId === run.id ? "page" : null },
            el("span", { className: "vis-trend-value" }, formatPct(rate.value)),
            el("span", { className: "vis-trend-plot" }, whisker, dot),
            el("span", { className: "vis-trend-date" }, new Intl.DateTimeFormat(lang, { day: "numeric", month: "short" }).format(new Date(createdAt)))
          )
        );
      })
    );
    return panel("visTrendTitle", "visTrendHint", el("div", { className: "vis-trend-scroll" }, plot), points.some((p) => p.partial) ? el("p", { className: "field-hint" }, t(lang, "visTrendPartial")) : null);
  }

  /* Comparison with the previous measurement */

  function changeSection(run) {
    const { comparison, baseline, channels } = run;
    if (!comparison) return null;
    const date = formatDate(baseline?.createdAt || comparison.baselineDate, lang);
    const labels = { mentionRate: "visMetricNamed", citationRate: "visMetricCited", sourceRate: "visMetricSourced" };
    const scopeName = (scope) => (scope === "overall" ? t(lang, "visAllEngines") : scope === "api" || scope === "cli" ? t(lang, channelKey(scope)) : engineName(scope));
    // The rows of an engine alone in its channel would repeat those of the channel.
    const scopes = new Set(comparison.changes.map((c) => c.scope));
    const repeated = new Set(channels.flatMap((c) => (c.engines.length === 1 && (scopes.has(c.channel) || scopes.has("overall")) ? c.engines : [])));
    const changes = comparison.changes.filter((c) => !repeated.has(c.scope));
    const isEngine = (c) => !["overall", "api", "cli"].includes(c.scope);
    const perEngine = changes.filter(isEngine);
    const totals = changes.filter((c) => !isEngine(c));
    const changeList = (rows) =>
      el(
        "ul",
        { className: "vis-changes" },
        ...rows.map((c) =>
          el(
            "li",
            { className: c.significant ? "is-real" : null },
            el("span", { className: "vis-change-what" }, `${scopeName(c.scope)}: ${t(lang, labels[c.metric]).toLocaleLowerCase(lang)}`),
            el("span", { className: "vis-change-move" }, `${formatPct(c.before)} → ${formatPct(c.after)}`),
            el("span", { className: "vis-change-verdict" }, t(lang, c.significant ? "visChangeReal" : "visChangeNoise"))
          )
        )
      );
    const channelLists = comparison.byChannel ? Object.entries(comparison.byChannel) : [[null, comparison]];
    const list = (key, channel, prompts) =>
      prompts?.length
        ? el(
            "div",
            null,
            el("h3", null, t(lang, key), channel ? ` (${t(lang, channelKey(channel))})` : ""),
            el("ul", { className: "vis-questions" }, ...prompts.map((p) => el("li", null, p)))
          )
        : null;
    return el(
      "section",
      { className: "vis-section", "aria-labelledby": "vis-change" },
      el(
        "div",
        { className: "section-head" },
        el("h2", { id: "vis-change" }, t(lang, "visChangeTitle", { date })),
        el("p", { className: "section-sub" }, t(lang, "visChangeHint"))
      ),
      baseline?.modelChanges.length
        ? el("div", { className: "vis-low-sample" }, ...baseline.modelChanges.map((m) => el("p", null, t(lang, "visChangeModel", { ...m, engine: engineName(m.engine) }))))
        : null,
      changes.length ? changeList(totals.length ? totals : perEngine) : el("p", { className: "muted-note" }, t(lang, "visChangeNone")),
      totals.length && perEngine.length
        ? el(
            "details",
            { className: "vis-question vis-change-engines", open: perEngine.some((c) => c.significant) },
            el("summary", null, iconSvg("chevron", 16), t(lang, "visByEngine")),
            changeList(perEngine)
          )
        : null,
      channelLists.some(([, c]) => c.gained?.length || c.lost?.length)
        ? el(
            "div",
            null,
            el("p", { className: "section-sub" }, t(lang, "visHalfHint")),
            el("div", { className: "vis-columns" }, ...channelLists.flatMap(([channel, c]) => [list("visGained", channel, c.gained), list("visLost", channel, c.lost)]))
          )
        : null,
      comparison.warnings?.length
        ? el("div", { className: "vis-panel" }, el("h3", null, t(lang, "visWarnings")), el("ul", { className: "vis-questions" }, ...comparison.warnings.map((w) => el("li", { lang: "en" }, w))))
        : null
    );
  }

  /* Answers */

  function answersSection({ report, channels }) {
    // Never one count for API engines and agents together: each channel has its own.
    const mixed = channels.length > 1;
    const countIn = (answers, engines) => {
      const measured = answers.filter((a) => a.ok && a.analysis && (!engines || engines.includes(a.engine)));
      return { measured: measured.length, hits: measured.filter((a) => a.analysis.mentioned).length };
    };
    const questions = new Map();
    for (const r of report.results) {
      const key = r.promptId || r.prompt;
      if (!questions.has(key)) questions.set(key, { prompt: r.prompt, kind: r.promptKind, answers: [] });
      questions.get(key).answers.push(r);
    }
    if (!questions.size) return null;
    const rows = [...questions.values()].map((q) => ({
      ...q,
      counts: mixed ? channels.map((c) => ({ channel: c.channel, ...countIn(q.answers, c.engines) })) : [{ channel: null, ...countIn(q.answers) }]
    }));
    const showKinds = new Set(rows.map((q) => q.kind)).size > 1;
    const filters = { all: { label: t(lang, "visFilterAll"), keep: () => true } };
    rows[0].counts.forEach(({ channel }, i) => {
      const suffix = channel ? ` (${t(lang, channelKey(channel))})` : "";
      filters[`never${i}`] = { label: t(lang, "visFilterNever") + suffix, keep: (q) => q.counts[i].measured > 0 && q.counts[i].hits === 0 };
      filters[`named${i}`] = { label: t(lang, "visFilterNamed") + suffix, keep: (q) => q.counts[i].hits > 0 };
    });
    const host = el("div", { className: "vis-answers" });
    const items = rows.map((q) => ({ q, node: questionItem(q, showKinds, report.runs) }));
    const empty = el("p", { className: "muted-note", hidden: true, role: "status" }, t(lang, "visFilterEmpty"));
    host.append(...items.map((i) => i.node), empty);
    const select = el(
      "select",
      {
        id: "vis-filter",
        onChange: () => {
          for (const { q, node } of items) node.hidden = !filters[select.value].keep(q);
          empty.hidden = items.some((i) => !i.node.hidden);
        }
      },
      ...Object.entries(filters).map(([value, { label }]) => el("option", { value }, label))
    );
    return el(
      "section",
      { className: "vis-section", "aria-labelledby": "vis-answers" },
      el(
        "div",
        { className: "vis-answers-head" },
        el(
          "div",
          { className: "section-head" },
          el("h2", { id: "vis-answers" }, t(lang, "visAnswersTitle")),
          el("p", { className: "section-sub" }, t(lang, "visAnswersHint"))
        ),
        el("div", { className: "filter-field" }, el("label", { for: "vis-filter" }, t(lang, "visFilterLabel")), select)
      ),
      host
    );
  }

  function questionItem(q, showKind, runs) {
    const body = el("div", { className: "vis-question-body" });
    return el(
      "details",
      {
        className: "vis-question",
        // Answers are long: their nodes are built only when a question is opened.
        onToggle: () => {
          if (!body.childNodes.length) body.append(...q.answers.map((a) => answerBlock(a, runs)));
        }
      },
      el(
        "summary",
        null,
        iconSvg("chevron", 16),
        el("span", { className: "vis-question-text" }, q.prompt, showKind && q.kind !== "discovery" ? el("span", { className: "vis-owner" }, ` (${t(lang, `visKind_${q.kind}`)})`) : null),
        el(
          "span",
          { className: "vis-question-counts" },
          ...q.counts.map(({ channel, hits, measured }) =>
            el(
              "span",
              { className: hits ? "vis-question-count is-named" : "vis-question-count" },
              channel ? `${t(lang, channelKey(channel))}: ` : "",
              measured ? t(lang, "visNamedCount", { hits, n: measured }) : t(lang, "visNotMeasured")
            )
          )
        )
      ),
      body
    );
  }

  function answerBlock(a, runs) {
    const outcome = !a.ok || !a.analysis ? "not-measured" : a.analysis.mentioned ? "named" : "not-named";
    const outcomeKey = { named: "visOutcomeNamed", "not-named": "visOutcomeNotNamed", "not-measured": "visOutcomeNotMeasured" }[outcome];
    const links = (a.citations || []).flatMap((c) => {
      const href = safeHttpUrl(c.url);
      return href ? [{ href, text: c.title || href }] : [];
    });
    return el(
      "article",
      { className: "vis-answer" },
      el(
        "p",
        { className: "vis-answer-head" },
        el("strong", null, engineName(a.engine)),
        runs > 1 ? `, ${t(lang, "visRunNumber", { n: a.run })}` : "",
        ": ",
        el("span", { className: `vis-outcome is-${outcome}` }, el("span", { className: "vis-dot", "aria-hidden": "true" }), t(lang, outcomeKey), a.analysis?.cited ? `, ${t(lang, "visOutcomeCited")}` : "")
      ),
      a.text ? el("p", { className: "vis-answer-text", dir: "auto" }, a.text) : null,
      a.error ? el("p", { className: "vis-log-error" }, a.error) : null,
      links.length
        ? el(
            "div",
            { className: "vis-answer-links" },
            el("p", null, t(lang, "visSources")),
            el("ul", null, ...links.map((l) => el("li", null, el("a", { href: l.href, target: "_blank", rel: "noopener noreferrer" }, l.text))))
          )
        : null
    );
  }

  function notesSection({ report, channels }) {
    const kinds = new Set(channels.map((c) => c.channel));
    const notes = [
      kinds.has("api") ? t(lang, "visNoteApi") : null,
      kinds.has("cli") ? t(lang, "visNoteCli") : null,
      t(lang, "visNoteNoise")
    ].filter(Boolean);
    const engineNotes = report.engines.filter((e) => e.note).map((e) => el("li", { lang: "en" }, `${engineName(e.id)}: ${e.note}`));
    return el(
      "section",
      { className: "vis-section", "aria-labelledby": "vis-notes" },
      el("h2", { id: "vis-notes" }, t(lang, "visNotesTitle")),
      el("ul", { className: "notes-list vis-notes" }, ...notes.map((n) => el("li", null, n)), ...engineNotes)
    );
  }

  return () => {
    active = false;
  };
}
