/** Turns a `VisibilityReport` into what the dashboard shows. Pure: no disk, no network. */
import { channelSummaries, compareVisibility, metricsFor } from "../visibility/analyze.js";
import { ENGINE_IDS } from "../visibility/config.js";
import { maxRequestsPerAnswer } from "../visibility/engines.js";
import type { EngineId, EngineKind, VisibilityMetrics, VisibilityReport } from "../visibility/types.js";
import type { VisibilityChannelView, VisibilityHistoryEntry, VisibilityRun, VisibilityShare } from "./contract.js";

const CHANNELS: readonly EngineKind[] = ["api", "cli"];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const isEngine = (v: unknown): v is EngineId => ENGINE_IDS.includes(v as EngineId);
const optional = (v: unknown, check: (x: unknown) => boolean) => v === undefined || check(v);
const listOf = (v: unknown, check: (x: unknown) => boolean) => Array.isArray(v) && v.every(check);
const isSource = (v: unknown) => isObject(v) && typeof v.url === "string" && optional(v.title, (x) => typeof x === "string");
const isAnalysis = (v: unknown) => isObject(v) && listOf(v.competitorsMentioned, isText) && listOf(v.competitorsCited, isText) && listOf(v.citedDomains, isText);
const isAnswer = (v: unknown) => isObject(v) && isText(v.prompt) && isEngine(v.engine) && typeof v.ok === "boolean" &&
  optional(v.text, (x) => typeof x === "string") && optional(v.error, (x) => typeof x === "string") &&
  optional(v.citations, (x) => listOf(x, isSource)) && optional(v.sources, (x) => listOf(x, isSource)) && optional(v.analysis, isAnalysis);

/** Checks that a file really is a visibility report before it enters the history. Throws a readable error. */
export function readVisibilityReport(raw: unknown): VisibilityReport {
  if (!isObject(raw) || raw.tool !== "geocheck" || raw.kind !== "visibility" || !isObject(raw.summary)) {
    throw new Error("This is not a geocheck visibility report. Save one with: geocheck visibility config.json --format json -o report.json");
  }
  const s = raw.summary;
  const valid = isText(raw.brand) && isText(raw.domain) && isText(raw.createdAt) && Number.isFinite(Date.parse(raw.createdAt)) &&
    Array.isArray(raw.engines) && raw.engines.length > 0 && raw.engines.every((e) => isObject(e) && isEngine(e.id) && typeof e.model === "string") &&
    listOf(raw.prompts, isText) && optional(raw.results, (x) => listOf(x, isAnswer)) &&
    isObject(s.overall) && isObject(s.byEngine) && Array.isArray(s.byPrompt) && optional(s.competitors, Array.isArray) && optional(s.topDomains, Array.isArray);
  if (!valid) throw new Error("The visibility report is damaged or was edited: some of its fields are missing.");
  return { ...raw, results: raw.results ?? [] } as unknown as VisibilityReport;
}

/** What each channel measured, with discovery questions apart from those that name the brand. */
export function channelViews(report: VisibilityReport): VisibilityChannelView[] {
  const summaries = channelSummaries(report);
  return CHANNELS.flatMap((channel): VisibilityChannelView[] => {
    const summary = summaries[channel];
    if (!summary) return [];
    const { engines } = summary;
    const byKind = report.summary.byKind?.[channel];
    const competitors = summary.competitors ?? report.summary.competitors ?? [];
    const base = {
      channel, engines, answers: summary.metrics.answers,
      ...(byKind ? { byKind } : {}),
      ...(summary.topDomains ? { topDomains: summary.topDomains } : {}),
    };

    if (byKind?.discovery) {
      // Same arithmetic as the report, over the discovery answers only.
      const results = report.results.filter((r) => r.promptKind === "discovery" && engines.includes(r.engine));
      const measured = results.filter((r) => r.ok && r.analysis);
      const rivals = competitors.map(({ name }) => ({
        name,
        mentionRate: measured.length ? measured.filter((r) => r.analysis!.competitorsMentioned.includes(name)).length / measured.length : null,
      }));
      return [{
        ...base, scope: "discovery", metrics: byKind.discovery,
        byEngine: Object.fromEntries(engines.map((id) => [id, metricsFor(results.filter((r) => r.engine === id))])),
        named: shares(report.brand, byKind.discovery, rivals),
      }];
    }
    const byEngine = Object.fromEntries(engines.flatMap((id) => (report.summary.byEngine[id] ? [[id, report.summary.byEngine[id]]] : [])));
    return [{ ...base, scope: "all", metrics: summary.metrics, byEngine, named: shares(report.brand, summary.metrics, competitors) }];
  });
}

function shares(brand: string, you: VisibilityMetrics, competitors: { name: string; mentionRate: number | null }[]): VisibilityShare[] {
  if (!you.mentionRate) return [];
  return [
    { name: brand, you: true, rate: you.mentionRate.value },
    ...competitors.flatMap((c) => (c.mentionRate === null ? [] : [{ name: c.name, you: false, rate: c.mentionRate }])),
  ].sort((a, b) => b.rate - a.rate || Number(b.you) - Number(a.you));
}

/** Planned calls that ended without an answer, for any reason. */
export function missingAnswers(report: VisibilityReport): number {
  const c = report.counts;
  return c ? Math.max(0, c.planned - c.completed) : report.summary.overall.failed ?? 0;
}

/** Calls a later run would make again on its own: not those that failed or were interrupted, which may have been billed. */
export function resumableCalls(report: VisibilityReport): number {
  const c = report.counts;
  return c ? Math.max(0, c.planned - c.completed - c.failed - c.pending) : 0;
}

/** The most billed requests those calls can take: an answer can need more than one (`maxRequestsPerAnswer`). */
export function resumableRequests(report: VisibilityReport): number {
  const perEngine = report.prompts.length * report.runs;
  return report.engines.reduce((sum, { id }) => {
    const settled = report.results.filter((r) => r.engine === id && r.state !== "rate_limited").length;
    return sum + Math.max(0, perEngine - settled) * maxRequestsPerAnswer(id);
  }, 0);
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
