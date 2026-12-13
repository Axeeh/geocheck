/** Turns a `VisibilityReport` into what the dashboard shows. Pure: no disk, no network. */
import { channelSummaries, compareVisibility, metricsFor } from "../visibility/analyze.js";
import { ENGINE_IDS } from "../visibility/config.js";
import { maxRequestsPerAnswer } from "../visibility/engines.js";
import type { AnswerRecord, EngineId, EngineKind, VisibilityComparison, VisibilityMetrics, VisibilityReport } from "../visibility/types.js";
import type { VisibilityChannelView, VisibilityHistoryEntry, VisibilityRun, VisibilityShare } from "./contract.js";

const CHANNELS: readonly EngineKind[] = ["api", "cli"];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const isEngine = (v: unknown): v is EngineId => ENGINE_IDS.includes(v as EngineId);
const optional = (v: unknown, check: (x: unknown) => boolean) => v === undefined || check(v);
const listOf = (v: unknown, check: (x: unknown) => boolean) => Array.isArray(v) && v.every(check);
const isSource = (v: unknown) => isObject(v) && typeof v.url === "string" && optional(v.title, (x) => typeof x === "string");
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isBoolean = (v: unknown) => typeof v === "boolean";
const isString = (v: unknown) => typeof v === "string";
const isDate = (v: unknown): v is string => isText(v) && Number.isFinite(Date.parse(v));
const oneOf = (...values: unknown[]) => (v: unknown) => values.includes(v);
const orNull = (check: (x: unknown) => boolean) => (v: unknown) => v === null || check(v);
/** Every field is there and passes its check. Fields older versions did not write are wrapped in `maybe`. */
const shape = (checks: Record<string, (x: unknown) => boolean>) => (v: unknown) => isObject(v) && Object.entries(checks).every(([key, check]) => check(v[key]));
const maybe = (check: (x: unknown) => boolean) => (v: unknown) => optional(v, check);
const arrayOf = (check: (x: unknown) => boolean) => (v: unknown) => listOf(v, check);
const recordOf = (isKey: (x: unknown) => boolean, check: (x: unknown) => boolean) => (v: unknown) =>
  isObject(v) && Object.entries(v).every(([key, value]) => isKey(key) && check(value));
const isChannel = oneOf(...CHANNELS);

const isRate = orNull(shape({ value: isNumber, low: isNumber, high: isNumber, hits: isNumber, n: isNumber }));
const isMetrics = shape({ answers: isNumber, mentionRate: isRate, citationRate: isRate, sourceRate: isRate, avgPosition: orNull(isNumber), shareOfVoice: orNull(isNumber) });
// Before 0.3.0 a competitor could be listed by its site alone: its name is then empty.
const isCompetitor = shape({ name: isString, mentionRate: orNull(isNumber) });
const isTopDomain = shape({ domain: isString, answers: isNumber, owner: isString });
const isSummary = shape({
  overall: isMetrics,
  byEngine: recordOf(isEngine, isMetrics),
  byPrompt: arrayOf(shape({ prompt: isText, byEngine: recordOf(isEngine, shape({ answers: isNumber, mentioned: isNumber })) })),
  competitors: maybe(arrayOf(isCompetitor)),
  topDomains: maybe(arrayOf(isTopDomain)),
  byChannel: maybe(recordOf(isChannel, shape({
    engines: arrayOf(isEngine), metrics: isMetrics, competitors: maybe(arrayOf(isCompetitor)), topDomains: maybe(arrayOf(isTopDomain)),
  }))),
  byKind: maybe(recordOf(isChannel, recordOf(oneOf("discovery", "control", "brand"), isMetrics))),
});
const gainedLost = { gained: arrayOf(isText), lost: arrayOf(isText) };
const isComparison = shape({
  baselineDate: isDate,
  changes: arrayOf(shape({ metric: oneOf("mentionRate", "citationRate", "sourceRate"), scope: isText, before: isNumber, after: isNumber, significant: isBoolean })),
  ...gainedLost,
  byChannel: maybe(recordOf(isChannel, shape(gainedLost))),
  warnings: maybe(arrayOf(isText)),
});
const isReportEngine = shape({
  id: isEngine, model: isString, requestedModel: maybe(isString), actualModels: maybe(arrayOf(isString)), note: maybe(isString), cliVersion: maybe(isString),
});
const isCounts = shape({ planned: isNumber, completed: isNumber, failed: isNumber, pending: isNumber });
const isAnalysis = (v: unknown) => isObject(v) && isBoolean(v.mentioned) && isBoolean(v.cited) && listOf(v.competitorsMentioned, isString) && listOf(v.competitorsCited, isString) && listOf(v.citedDomains, isString);
const isAnswer = (v: unknown) => isObject(v) && isText(v.prompt) && isEngine(v.engine) && typeof v.ok === "boolean" && Number.isInteger(v.run) &&
  optional(v.promptKind, oneOf("discovery", "control", "brand", "legacy")) && optional(v.promptId, isText) &&
  optional(v.text, (x) => typeof x === "string") && optional(v.error, (x) => typeof x === "string") &&
  optional(v.citations, (x) => listOf(x, isSource)) && optional(v.sources, (x) => listOf(x, isSource)) && optional(v.analysis, isAnalysis);

/** Checks that a file really is a visibility report before it enters the history. Throws a readable error. */
export function readVisibilityReport(raw: unknown): VisibilityReport {
  if (!isObject(raw) || raw.tool !== "geocheck" || raw.kind !== "visibility" || !isObject(raw.summary)) {
    throw new Error("This is not a geocheck visibility report. Save one with: geocheck visibility config.json --format json -o report.json");
  }
  const valid = isText(raw.brand) && isText(raw.domain) && isDate(raw.createdAt) && isNumber(raw.runs) && raw.runs > 0 &&
    listOf(raw.engines, isReportEngine) && (raw.engines as unknown[]).length > 0 &&
    listOf(raw.prompts, isText) && optional(raw.results, (x) => listOf(x, isAnswer)) &&
    isSummary(raw.summary) && optional(raw.counts, isCounts) && optional(raw.comparison, isComparison) && optional(raw.panelHash, isText);
  if (!valid) throw new Error("The visibility report is damaged or was edited: some of its fields are missing.");
  const report = { ...raw, results: raw.results ?? [] } as unknown as VisibilityReport;
  return report.comparison ? { ...report, comparison: withoutPooledChanges(report, report.comparison) } : report;
}

/**
 * Before 0.3.0 API engines and CLI agents were compared as one, and the report does not say which engines its
 * baseline had: everything that could be pooled is dropped, the changes of each engine are kept.
 */
function withoutPooledChanges(report: VisibilityReport, comparison: VisibilityComparison): VisibilityComparison | undefined {
  if (report.summary.byChannel) return comparison;
  const changes = comparison.changes.filter((c) => c.scope !== "overall");
  return changes.length || comparison.byChannel || comparison.warnings?.length ? { ...comparison, changes, gained: [], lost: [] } : undefined;
}

/** What each channel measured, with discovery questions apart from those that name the brand. */
export function channelViews(report: VisibilityReport): VisibilityChannelView[] {
  const summaries = channelSummaries(report);
  const mixed = Object.keys(summaries).length > 1;
  return CHANNELS.flatMap((channel): VisibilityChannelView[] => {
    const summary = summaries[channel];
    if (!summary) return [];
    const { engines } = summary;
    const byKind = report.summary.byKind?.[channel];
    const competitors = summary.competitors ?? report.summary.competitors ?? [];
    /** Competitor rates over some answers only, with the same arithmetic as the report. */
    const rivalsIn = (results: AnswerRecord[]) => {
      const measured = results.filter((r) => r.ok && r.analysis);
      return competitors.map(({ name }) => ({
        name,
        mentionRate: measured.length ? measured.filter((r) => r.analysis!.competitorsMentioned.includes(name)).length / measured.length : null,
      }));
    };
    const base = {
      channel, engines, answers: summary.metrics.answers,
      ...(byKind ? { byKind } : {}),
      ...(summary.topDomains ? { topDomains: summary.topDomains } : {}),
    };

    if (byKind?.discovery) {
      const results = report.results.filter((r) => r.promptKind === "discovery" && engines.includes(r.engine));
      return [{
        ...base, scope: "discovery", metrics: byKind.discovery,
        byEngine: Object.fromEntries(engines.map((id) => [id, metricsFor(results.filter((r) => r.engine === id))])),
        named: shares(report.brand, byKind.discovery, rivalsIn(results)),
      }];
    }
    const byEngine = Object.fromEntries(engines.flatMap((id) => (report.summary.byEngine[id] ? [[id, report.summary.byEngine[id]]] : [])));
    // Before 0.3.0 the competitor rates of a mixed run pooled both channels: count them again from the answers of this one.
    const pooled = mixed && !summary.competitors;
    const rivals = pooled ? rivalsIn(report.results.filter((r) => engines.includes(r.engine))) : competitors;
    const named = pooled && !report.results.length ? [] : shares(report.brand, summary.metrics, rivals);
    return [{ ...base, scope: "all", metrics: summary.metrics, byEngine, named }];
  });
}

function shares(brand: string, you: VisibilityMetrics, competitors: { name: string; mentionRate: number | null }[]): VisibilityShare[] {
  if (!you.mentionRate) return [];
  return [
    { name: brand, you: true, rate: you.mentionRate.value },
    ...competitors.flatMap((c) => (c.mentionRate === null || !c.name.trim() ? [] : [{ name: c.name, you: false, rate: c.mentionRate }])),
  ].sort((a, b) => b.rate - a.rate || Number(b.you) - Number(a.you));
}

/** Planned calls that ended without an answer, for any reason. */
export function missingAnswers(report: VisibilityReport): number {
  const c = report.counts;
  return c ? Math.max(0, c.planned - c.completed) : report.summary.overall.failed ?? 0;
}

/** Answers each engine still owes: not those that failed or were interrupted, which may have been billed. Engines with none are left out. */
export function missingByEngine(report: VisibilityReport): Map<EngineId, number> {
  const perEngine = report.prompts.length * report.runs;
  return new Map(report.engines.flatMap(({ id }): [EngineId, number][] => {
    const missing = perEngine - report.results.filter((r) => r.engine === id && r.state !== "rate_limited").length;
    return missing > 0 ? [[id, missing]] : [];
  }));
}

/** Calls a later run would make on its own. Reports without counts (before 0.3.0) cannot be resumed. */
export function resumableCalls(report: VisibilityReport): number {
  return report.counts ? [...missingByEngine(report).values()].reduce((a, b) => a + b, 0) : 0;
}

/** The most billed requests those calls can take: an answer can need more than one (`maxRequestsPerAnswer`). */
export function resumableRequests(report: VisibilityReport): number {
  return [...missingByEngine(report)].reduce((sum, [id, missing]) => sum + missing * maxRequestsPerAnswer(id), 0);
}

export function historyEntry(id: string, source: VisibilityRun["source"], report: VisibilityReport): VisibilityHistoryEntry {
  return {
    id, source, brand: report.brand, domain: report.domain, createdAt: report.createdAt,
    ...(report.panelHash ? { panelHash: report.panelHash } : {}),
    questions: report.prompts.length,
    partial: missingAnswers(report) > 0,
    channels: channelViews(report).map(({ channel, engines, scope, metrics }) => ({
      channel, engines, scope, mentionRate: metrics.mentionRate, citationRate: metrics.citationRate,
    })),
  };
}

/** Compares with the previous measurement of the same panel and names the engines whose model changed in between. */
export function compareWithPrevious(previous: { id: string; report: VisibilityReport }, report: VisibilityReport): Pick<VisibilityRun, "baseline" | "comparison"> {
  const modelOf = (r: VisibilityReport, id: EngineId) => {
    const e = r.engines.find((x) => x.id === id);
    return e?.actualModels?.join(", ") || e?.requestedModel || e?.model;
  };
  const modelChanges = report.engines.flatMap(({ id: engine }) => {
    const before = modelOf(previous.report, engine), after = modelOf(report, engine);
    return before && after && before !== after ? [{ engine, before, after }] : [];
  });
  return {
    baseline: { id: previous.id, createdAt: previous.report.createdAt, modelChanges },
    comparison: compareVisibility(previous.report, report),
  };
}
