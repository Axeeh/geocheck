// AI visibility start (#/visibility): the questions, the engines, the call count to confirm, past measurements.

import { deleteMeasurement, engineName, getEngines, getMeasurements, getRunning, importReport, planMeasurement, startMeasurement } from "../visibility-api.js";
import { configToForm, EMPTY_FORM, formToConfig, questionCount } from "../visibility-config.js";
import { isMockMode } from "../api.js";
import { formatDate, formatPct, t } from "../i18n.js";
import { el, clear, iconSvg } from "../dom.js";
import { modeNav } from "./mode-nav.js";

const MAX_RUNS = 10;
const REQUIRED = { brand: "visErrBrand", domain: "visErrDomain", discovery: "visErrQuestions" };

const DRAFT_KEY = "geocheck.visibility.draft";
/** `from` is the audited site the form was opened for, when there is one. */
const emptyDraft = () => ({ form: { ...EMPTY_FORM }, base: null, engines: null, runs: 1, from: null });

/** The questions take time to write: they outlive the tab, also after a run that got no answer. */
function savedDraft() {
  if (isMockMode()) return null;
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY));
    if (!saved?.form) return null;
    const form = Object.fromEntries(Object.keys(EMPTY_FORM).map((key) => [key, typeof saved.form[key] === "string" ? saved.form[key] : ""]));
    const runs = Number.isInteger(saved.runs) ? Math.min(MAX_RUNS, Math.max(1, saved.runs)) : 1;
    return { form, base: saved.base ?? null, engines: Array.isArray(saved.engines) ? saved.engines : null, runs, from: typeof saved.from === "string" ? saved.from : null };
  } catch {
    return null;
  }
}

function saveDraft({ form, base, engines, runs, from }) {
  if (isMockMode()) return;
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ form, base, engines, runs, from }));
  } catch {
    // Storage can be full or blocked: the draft then lasts as long as the page.
  }
}

export function renderVisibilityStartView(container, route, ctx) {
  const { lang, navigate, state, announce } = ctx;
  clear(container);

  // The draft survives a language switch, a look at a report and a failed start.
  const draft = (state.visibilityDraft ??= savedDraft() ?? emptyDraft());
  // Coming from the audit of another site: the questions in the form were about a different business.
  if (route.domain && draft.from !== route.domain) {
    if (draft.form.domain.trim() && draft.form.domain.trim() !== route.domain) Object.assign(draft, emptyDraft());
    draft.form.domain = route.domain;
    draft.from = route.domain;
  }

  let active = true;
  let engines = null;
  let plan = null;
  let busy = false;
  /** Counts the edits: a plan asked for before the last one no longer describes the form. */
  let revision = 0;

  /* Fields */

  const fieldError = (name) => el("p", { id: `vis-${name}-error`, className: "field-error", role: "alert", hidden: true });
  const errors = { brand: fieldError("brand"), domain: fieldError("domain"), discovery: fieldError("discovery"), engines: fieldError("engines") };
  const inputs = {};

  function showError(name, message) {
    errors[name].textContent = message;
    errors[name].hidden = !message;
    if (inputs[name]) {
      if (message) inputs[name].setAttribute("aria-invalid", "true");
      else inputs[name].removeAttribute("aria-invalid");
    }
  }

  function field(name, labelKey, hintKey, attrs = {}) {
    const id = `vis-${name}`;
    const { tag = "input", ...rest } = attrs;
    const input = el(tag, {
      id,
      name,
      ...(tag === "input" ? { type: "text" } : {}),
      autocomplete: "off",
      "aria-describedby": [hintKey && `${id}-hint`, errors[name] && `${id}-error`].filter(Boolean).join(" ") || null,
      ...rest,
      value: draft.form[name],
      onInput: () => {
        draft.form[name] = input.value;
        if (errors[name]) showError(name, "");
        refreshPlan();
      }
    });
    inputs[name] = input;
    return el(
      "div",
      { className: "field-group" },
      el("label", { for: id }, t(lang, labelKey)),
      input,
      errors[name] || null,
      hintKey ? el("p", { id: `${id}-hint`, className: "field-hint" }, t(lang, hintKey)) : null
    );
  }

  const disclosure = (summaryKey, open, ...children) =>
    el(
      "details",
      { className: "options-disclosure", open },
      el("summary", { className: "options-summary" }, iconSvg("chevron", 16), t(lang, summaryKey)),
      ...children
    );

  const filled = (...names) => names.some((name) => draft.form[name].trim());

  /* Engines */

  const engineHost = el("div", { className: "vis-engine-groups" }, el("p", { className: "muted-note" }, t(lang, "visEnginesLoading")));

  function engineOption(engine) {
    const checkbox = el("input", {
      type: "checkbox",
      name: "engine",
      value: engine.id,
      checked: draft.engines.includes(engine.id),
      disabled: !engine.ready,
      onChange: () => {
        draft.engines = engines.filter((e) => (e.id === engine.id ? checkbox.checked : draft.engines.includes(e.id))).map((e) => e.id);
        showError("engines", "");
        refreshPlan();
      }
    });
    const needs = engine.ready
      ? null
      : t(lang, engine.kind === "cli" ? "visEngineNeedsCommand" : "visEngineNeedsKey", { name: engine.needs.join(t(lang, "visOr")) });
    return el(
      "li",
      null,
      el(
        "label",
        { className: engine.ready ? "checkbox-label" : "checkbox-label is-unavailable" },
        checkbox,
        el("span", null, el("strong", null, engineName(engine.id)), el("span", { className: "field-hint" }, needs || t(lang, "visConfirmModel", { model: engine.model })))
      )
    );
  }

  function renderEngines() {
    clear(engineHost);
    const group = (kind, titleKey, hintKey) => {
      const list = engines.filter((e) => e.kind === kind);
      return list.length
        ? el(
            "div",
            { className: "vis-engine-group", role: "group", "aria-label": t(lang, titleKey) },
            el("h3", null, t(lang, titleKey)),
            el("p", { className: "field-hint" }, t(lang, hintKey)),
            el("ul", { className: "vis-engine-list" }, ...list.map(engineOption))
          )
        : null;
    };
    for (const node of [group("api", "visEnginesApi", "visEnginesApiHint"), group("cli", "visEnginesCli", "visEnginesCliHint")]) {
      if (node) engineHost.appendChild(node);
    }
  }

  const runsInput = el("input", {
    id: "vis-runs",
    name: "runs",
    type: "number",
    min: "1",
    max: String(MAX_RUNS),
    value: String(draft.runs),
    "aria-describedby": "vis-runs-hint",
    onInput: () => {
      const runs = Number.parseInt(runsInput.value, 10);
      draft.runs = Math.min(MAX_RUNS, Math.max(1, runs || 1));
      refreshPlan();
    },
    onChange: () => {
      runsInput.value = String(draft.runs);
    }
  });

  /* Plan and confirmation */

  const planLine = el("p", { className: "vis-plan-line", "aria-live": "polite" });
  const reviewBtn = el("button", { type: "submit", className: "btn btn-primary btn-analyze" }, t(lang, "visReview"));
  const planHost = el("div", { className: "vis-plan" });
  const formError = el("p", { className: "field-error", role: "alert", hidden: true });

  function setFormError(message) {
    formError.textContent = message || "";
    formError.hidden = !message;
  }

  /** Any change to the form withdraws a confirmation already on screen. */
  function refreshPlan() {
    plan = null;
    revision++;
    saveDraft(draft);
    setFormError("");
    renderPlan();
  }

  function renderPlan() {
    clear(planHost);
    if (plan) {
      planHost.appendChild(confirmBox());
      return;
    }
    const questions = questionCount(draft.form);
    const count = draft.engines?.length || 0;
    planLine.textContent =
      questions && count
        ? t(lang, "visPlan", { questions, engines: count, runs: draft.runs, calls: questions * count * draft.runs })
        : t(lang, "visPlanEmpty");
    reviewBtn.disabled = busy;
    reviewBtn.textContent = t(lang, busy ? "visReviewing" : "visReview");
    planHost.append(planLine, formError, reviewBtn);
  }

  function confirmBox() {
    const callsOf = (kind) => plan.engines.filter((e) => e.kind === kind).length * plan.questions * plan.runs;
    const startBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-primary",
        disabled: busy,
        onClick: async () => {
          if (busy) return;
          busy = true;
          startBtn.disabled = true;
          startBtn.textContent = t(lang, "visConfirmStarting");
          try {
            const { id } = await startMeasurement(plan);
            if (active) navigate(`#/visibility/run/${encodeURIComponent(id)}`);
          } catch (err) {
            if (!active) return;
            busy = false;
            plan = null;
            renderPlan();
            setFormError(err.message);
          }
        }
      },
      t(lang, "visConfirmStart")
    );
    return el(
      "section",
      { className: "vis-confirm", "aria-labelledby": "vis-confirm-heading" },
      el("h3", { id: "vis-confirm-heading", tabindex: "-1" }, t(lang, "visConfirmTitle", { calls: plan.calls })),
      callsOf("api") ? el("p", null, t(lang, "visConfirmApi", { calls: callsOf("api") })) : null,
      plan.maxRequests > plan.calls ? el("p", null, t(lang, "visConfirmMax", { max: plan.maxRequests })) : null,
      callsOf("cli") ? el("p", null, t(lang, "visConfirmCli", { calls: callsOf("cli") })) : null,
      el(
        "ul",
        { className: "vis-confirm-engines" },
        ...plan.engines.map((e) =>
          el("li", null, el("strong", null, engineName(e.id)), `, ${t(lang, "visConfirmModel", { model: e.model })}`, e.note ? el("span", { className: "field-hint" }, e.note) : null)
        )
      ),
      el(
        "div",
        { className: "vis-confirm-actions" },
        startBtn,
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary",
            onClick: () => {
              refreshPlan();
              reviewBtn.focus();
            }
          },
          t(lang, "visConfirmBack")
        )
      )
    );
  }

  const payload = () => ({ config: formToConfig(draft.form, draft.base), engines: draft.engines, runs: draft.runs });

  async function handleReview(ev) {
    ev.preventDefault();
    if (busy || plan) return;
    let first = null;
    for (const [name, key] of Object.entries(REQUIRED)) {
      const missing = name === "discovery" ? questionCount(draft.form) === 0 : !draft.form[name].trim();
      showError(name, missing ? t(lang, key) : "");
      if (missing) first ??= inputs[name];
    }
    if (!draft.engines?.length) {
      showError("engines", t(lang, "visErrEngines"));
      first ??= engineHost.querySelector("input:not(:disabled)");
    }
    if (first) {
      first.focus();
      return;
    }
    if (!draft.engines?.length) return;

    busy = true;
    setFormError("");
    renderPlan();
    let failure = "";
    const asked = revision;
    try {
      const result = await planMeasurement(payload());
      if (active && asked === revision) plan = result;
    } catch (err) {
      failure = err.message;
    }
    busy = false;
    if (!active) return;
    renderPlan();
    setFormError(failure);
    document.getElementById("vis-confirm-heading")?.focus();
  }

  /* Files written by the CLI */

  const fileNote = el("p", { className: "vis-file-note", role: "status" });

  function filePicker(labelKey, onData) {
    const input = el("input", {
      type: "file",
      accept: ".json,application/json",
      className: "sr-only",
      tabindex: "-1",
      "aria-hidden": "true",
      onChange: async () => {
        const file = input.files[0];
        input.value = "";
        if (!file) return;
        let data;
        try {
          data = JSON.parse(await file.text());
        } catch {
          if (!active) return;
          fileNote.textContent = t(lang, "visFileBad");
          return;
        }
        // The person may have moved on while the file was read.
        if (active) await onData(data);
      }
    });
    return [
      input,
      el("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => input.click() }, iconSvg("upload", 16), t(lang, labelKey))
    ];
  }

  const loadConfig = (config) => {
    try {
      draft.form = configToForm(config);
      draft.base = config;
      saveDraft(draft);
    } catch {
      fileNote.textContent = t(lang, "visConfigBad");
      return;
    }
    renderVisibilityStartViewAgain(t(lang, "visConfigLoaded"));
  };

  const loadReport = async (report) => {
    try {
      const { id } = await importReport(report);
      if (active) navigate(`#/visibility/report/${encodeURIComponent(id)}`);
    } catch (err) {
      fileNote.textContent = err.message;
    }
  };

  function renderVisibilityStartViewAgain(message) {
    draft.notice = message;
    navigate("#/visibility", { replace: true });
  }

  /* Page */

  const competitors = field("competitors", "visCompetitors", "visCompetitorsHint", {
    tag: "textarea",
    rows: "3",
    placeholder: "Corner Bakery, corner-bakery.example"
  });

  const form = el(
    "form",
    { className: "vis-form", onSubmit: handleReview, novalidate: true },
    el(
      "fieldset",
      null,
      el("legend", null, t(lang, "visBusiness")),
      el(
        "div",
        { className: "options-grid" },
        field("brand", "visBrand", "visBrandHint"),
        field("domain", "visDomain", "visDomainHint", { placeholder: "example.com", inputmode: "url", spellcheck: "false" })
      ),
      competitors,
      disclosure(
        "visMoreBusiness",
        filled("aliases", "language", "country", "city"),
        field("aliases", "visAliases", "visAliasesHint", { tag: "textarea", rows: "2" }),
        el(
          "div",
          { className: "options-grid vis-grid-3" },
          field("city", "visCity"),
          field("country", "visCountry", null, { placeholder: "IT", maxlength: "2" }),
          field("language", "visLanguage", "visLanguageHint", { placeholder: lang === "it" ? "it-IT" : "en-US" })
        ),
        el("p", { className: "field-hint" }, t(lang, "visLocationHint"))
      )
    ),
    el(
      "fieldset",
      null,
      el("legend", null, t(lang, "visQuestions")),
      field("discovery", "visDiscovery", "visDiscoveryHint", { tag: "textarea", rows: "7", placeholder: t(lang, "visDiscoveryPlaceholder") }),
      disclosure(
        "visMoreQuestions",
        filled("brandQuestions", "control"),
        field("brandQuestions", "visBrandQuestions", "visBrandQuestionsHint", { tag: "textarea", rows: "3" }),
        field("control", "visControl", "visControlHint", { tag: "textarea", rows: "2" })
      )
    ),
    el(
      "fieldset",
      null,
      el("legend", null, t(lang, "visEngines")),
      engineHost,
      errors.engines,
      el(
        "div",
        { className: "field-group vis-runs-field" },
        el("label", { for: "vis-runs" }, t(lang, "visRuns")),
        runsInput,
        el("p", { id: "vis-runs-hint", className: "field-hint" }, t(lang, "visRunsHint"))
      )
    ),
    planHost
  );

  const historyHost = el("div", { className: "history-content" });

  const clearBtn = el(
    "button",
    {
      type: "button",
      className: "btn btn-ghost btn-sm",
      onClick: () => {
        Object.assign(draft, emptyDraft(), { from: draft.from });
        saveDraft(draft);
        renderVisibilityStartViewAgain(t(lang, "visCleared"));
      }
    },
    t(lang, "visClear")
  );
  const runningHost = el("div", { role: "status" });

  container.append(
    modeNav(lang, "visibility"),
    el(
      "section",
      { className: "start-hero", "aria-labelledby": "vis-heading" },
      el("h1", { id: "vis-heading", className: "display-title" }, t(lang, "visTitle")),
      el("p", { className: "lead" }, t(lang, "visLead")),
      runningHost,
      el(
        "div",
        { className: "vis-files" },
        el("div", { className: "vis-files-row" }, ...filePicker("visLoadConfig", loadConfig), ...filePicker("visLoadReport", loadReport), clearBtn),
        el("p", { className: "field-hint" }, t(lang, "visFilesHint")),
        fileNote
      ),
      form
    ),
    el(
      "section",
      { className: "history-section", "aria-labelledby": "vis-history-heading" },
      el(
        "div",
        { className: "section-head" },
        el("h2", { id: "vis-history-heading" }, t(lang, "visHistoryTitle")),
        el("p", { className: "section-sub" }, t(lang, "visHistorySubtitle"))
      ),
      historyHost
    )
  );
  if (draft.notice) {
    fileNote.textContent = draft.notice;
    delete draft.notice;
  }
  renderPlan();

  getRunning()
    .then((run) => {
      if (!active || !run) return;
      runningHost.appendChild(
        el(
          "section",
          { className: "vis-notice" },
          el("h2", null, t(lang, "visRunningTitle", { brand: run.brand })),
          el("p", null, t(lang, "visProgressCount", { done: run.done, total: run.total })),
          el("a", { className: "btn btn-secondary", href: `#/visibility/run/${encodeURIComponent(run.id)}` }, t(lang, "visRunningOpen"))
        )
      );
    })
    .catch(() => {
      // Only a shortcut: starting a second measurement says that one is running.
    });

  getEngines()
    .then((list) => {
      if (!active) return;
      engines = list;
      const ready = new Set(list.filter((e) => e.ready).map((e) => e.id));
      // Subscription agents are never selected on their own.
      draft.engines = draft.engines ? draft.engines.filter((id) => ready.has(id)) : list.filter((e) => e.ready && e.kind === "api").map((e) => e.id);
      renderEngines();
      renderPlan();
    })
    .catch((err) => {
      if (!active) return;
      clear(engineHost);
      engineHost.appendChild(el("p", { className: "field-error" }, err.message));
    });

  renderHistory(historyHost, lang, announce, () => active);

  return () => {
    active = false;
  };
}

function renderHistory(host, lang, announce, isActive) {
  let items = null;
  let error = null;
  let confirming = null;

  const row = (item) => {
    const href = `#/visibility/report/${encodeURIComponent(item.id)}`;
    const questions = item.questions === 1 ? t(lang, "visQuestionsCountOne") : t(lang, "visQuestionsCount", { count: item.questions });
    const setConfirming = (id) => {
      confirming = id;
      draw();
    };
    const remove = async () => {
      try {
        await deleteMeasurement(item.id);
        items = items.filter((x) => x.id !== item.id);
        announce(t(lang, "visHistoryDeleted"));
      } catch (err) {
        error = err.message;
      }
      confirming = null;
      if (isActive()) draw();
    };
    return el(
      "li",
      { className: "history-row" },
      el(
        "div",
        { className: "history-main" },
        el(
          "div",
          { className: "history-target-line" },
          el("a", { className: "history-target-link", href }, item.brand),
          item.partial ? el("span", { className: "meta-pill" }, t(lang, "visPartialTag")) : null,
          item.source === "import" ? el("span", { className: "meta-pill" }, t(lang, "visImportTag")) : null
        ),
        el(
          "div",
          { className: "history-meta" },
          el("time", { datetime: item.createdAt }, formatDate(item.createdAt, lang, true)),
          ` · ${questions} · ${item.channels.flatMap((c) => c.engines).map(engineName).join(", ")}`
        )
      ),
      el(
        "div",
        { className: "history-metrics" },
        ...item.channels
          .filter((c) => c.mentionRate)
          .map((c) =>
            el(
              "span",
              { className: "score-chip vis-chip" },
              el("strong", { className: "score-chip-num" }, formatPct(c.mentionRate.value)),
              el("span", null, t(lang, "visNamedChip")),
              item.channels.length > 1 ? el("span", null, `(${t(lang, c.channel === "api" ? "visChannelApi" : "visChannelCli")})`) : null
            )
          )
      ),
      confirming === item.id
        ? el(
            "div",
            { className: "history-confirm" },
            el("span", { className: "confirm-text" }, t(lang, "visHistoryDeleteConfirm")),
            el("button", { type: "button", className: "btn btn-danger btn-sm", onClick: remove }, t(lang, "historyConfirmYes")),
            el("button", { type: "button", className: "btn btn-ghost btn-sm", onClick: () => setConfirming(null) }, t(lang, "historyConfirmCancel"))
          )
        : el(
            "div",
            { className: "history-actions" },
            el("a", { className: "btn btn-secondary btn-sm", href, "aria-label": `${t(lang, "historyOpen")}: ${item.brand}` }, t(lang, "historyOpen")),
            el(
              "button",
              {
                type: "button",
                className: "btn btn-icon",
                "aria-label": `${t(lang, "historyDelete")}: ${item.brand}, ${formatDate(item.createdAt, lang)}`,
                title: t(lang, "historyDelete"),
                onClick: () => setConfirming(item.id)
              },
              iconSvg("trash", 17)
            )
          )
    );
  };

  function draw() {
    clear(host);
    if (error) host.appendChild(el("p", { className: "field-error", role: "alert" }, error));
    if (items === null) {
      if (!error) host.appendChild(el("p", { className: "muted-note" }, t(lang, "visHistoryLoading")));
    } else if (!items.length) {
      host.appendChild(el("div", { className: "empty-panel" }, el("p", null, t(lang, "visHistoryEmpty"))));
    } else {
      host.appendChild(el("ul", { className: "history-list" }, ...items.map(row)));
    }
  }

  draw();
  getMeasurements()
    .then((list) => {
      items = list;
    })
    .catch((err) => {
      error = err.message;
    })
    .then(() => isActive() && draw());
}
