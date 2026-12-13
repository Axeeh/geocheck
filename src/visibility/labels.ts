/**
 * Manual answer labels: a person says who each answer really names, and `evaluateLabels`
 * measures how often the text matching agrees. Pure except for `labelAnswers`, whose
 * questions, output and saving are injected.
 */
import { createHash } from "node:crypto";
import { analyzeAnswer, wilson } from "./analyze.js";
import { ENGINES } from "./engines.js";
import type {
  AnswerAnalysis, AnswerLabel, AnswerRecord, EngineId, EngineKind, LabelDisagreement, LabelEvaluation, MatchScore,
  VisibilityConfig, VisibilityLabels, VisibilityReport,
} from "./types.js";

const CHANNELS: readonly EngineKind[] = ["api", "cli"];
const EXCERPT = 240;

type LabelableAnswer = AnswerRecord & { text: string };

/** Identifies an answer by what was asked and what came back, so a label can never move to another text. */
export function answerId(answer: Pick<AnswerRecord, "engine" | "prompt" | "run" | "text">): string {
  return createHash("sha256").update(JSON.stringify([answer.engine, answer.prompt, answer.run, answer.text ?? ""])).digest("hex").slice(0, 16);
}

/**
 * The measured answers of a report with their ids, in id order. Ids are hashes, so the order is
 * unrelated to the question, the engine or the verdict: whoever stops early has labelled a fair sample.
 */
export function labelQueue(report: VisibilityReport, engines?: EngineId[]): { id: string; answer: LabelableAnswer }[] {
  const byId = new Map<string, LabelableAnswer>();
  for (const answer of report.results) {
    if (!answer.ok || !answer.text?.trim() || (engines && !engines.includes(answer.engine))) continue;
    byId.set(answerId(answer), answer as LabelableAnswer);
  }
  return [...byId].map(([id, answer]) => ({ id, answer })).sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * Competitor names, each once: two rivals with the same name and different sites cannot be told
 * apart by a label. Before 0.3.0 one could have a site and no name: it is left out.
 */
const uniqueNames = (competitors: { name: string }[] | undefined) => [...new Set((competitors ?? []).map((c) => c.name).filter(Boolean))];

/** Names of the competitors the report looked for. */
export function reportCompetitors(report: VisibilityReport): string[] {
  return uniqueNames(report.summary.competitors);
}

export function createLabels(report: VisibilityReport, now = new Date()): VisibilityLabels {
  const at = now.toISOString();
  return { tool: "geocheck", kind: "visibility-labels", schemaVersion: 1, brand: report.brand, domain: report.domain, createdAt: at, updatedAt: at, labels: [] };
}

/** Every answer not labelled yet, with its text and empty labels, to fill in with an editor. Existing labels are kept. */
export function labelTemplate(report: VisibilityReport, labels: VisibilityLabels, engines?: EngineId[]): VisibilityLabels {
  const known = new Set(labels.labels.map((l) => l.id));
  const names = reportCompetitors(report);
  const added = labelQueue(report, engines).filter(({ id }) => !known.has(id)).map(({ id, answer }): AnswerLabel => ({
    ...labelFor(id, answer), answer: answer.text, competitors: Object.fromEntries(names.map((n) => [n, null])),
  }));
  return { ...labels, labels: [...labels.labels, ...added] };
}

function labelFor(id: string, answer: AnswerRecord): AnswerLabel {
  return {
    id, engine: answer.engine, prompt: answer.prompt, ...(answer.promptId ? { promptId: answer.promptId } : {}), run: answer.run,
    mentioned: null, competitors: {},
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Checks a labels file, edited by hand or not. Throws a readable error. */
export function readLabels(raw: unknown): VisibilityLabels {
  if (!isObject(raw) || raw.tool !== "geocheck" || raw.kind !== "visibility-labels" || !Array.isArray(raw.labels)) {
    throw new Error("This is not a geocheck labels file. Create one with: geocheck label report.json");
  }
  if (raw.schemaVersion !== 1) throw new Error(`This labels file has schema version ${String(raw.schemaVersion)}, this geocheck reads version 1.`);
  if (typeof raw.brand !== "string" || typeof raw.domain !== "string") throw new Error("The labels file has no brand or domain.");
  const seen = new Set<string>();
  raw.labels.forEach((label: unknown, i) => {
    const at = `Label ${i + 1}`;
    if (!isObject(label) || typeof label.id !== "string" || !label.id) throw new Error(`${at} has no id.`);
    if (seen.has(label.id)) throw new Error(`${at} repeats the id ${label.id}.`);
    seen.add(label.id);
    if (label.mentioned !== null && label.mentioned !== "unsure" && typeof label.mentioned !== "boolean") {
      throw new Error(`${at} (${label.id}): "mentioned" must be true, false, "unsure" or null.`);
    }
    if (!isObject(label.competitors) || Object.values(label.competitors).some((v) => v !== null && typeof v !== "boolean")) {
      throw new Error(`${at} (${label.id}): "competitors" must map each name to true, false or null.`);
    }
  });
  return raw as unknown as VisibilityLabels;
}

/** Labels say who an answer names, so they only make sense for the brand they were given for. */
export function assertSameSubject(report: VisibilityReport, labels: Pick<VisibilityLabels, "brand" | "domain">): void {
  if (labels.domain !== report.domain || labels.brand !== report.brand) {
    throw new Error(`The labels file is for ${oneLine(labels.brand)} (${oneLine(labels.domain)}), the report is for ${oneLine(report.brand)} (${oneLine(report.domain)}).`);
  }
}

/** Keeps line breaks and tabs, drops the control characters an answer could use to drive the terminal. */
export function printable(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
}

/** `printable`, on a single line. */
export const oneLine = (text: string) => printable(text.replace(/\s+/g, " ")).trim();

export interface LabelIO {
  /** Shows a question and resolves with the typed line, or null when the input is closed. */
  ask(question: string): Promise<string | null>;
  write(text: string): void;
  /**
   * Called as soon as something is answered, so stopping at any point loses nothing. `change` holds
   * only what was just given: add it with `mergeLabels` to the labels as they are now.
   */
  save(change: AnswerLabel): void;
}

export interface LabelOptions {
  engines?: EngineId[];
  /** Stop after this many answers. */
  limit?: number;
}

/** Whether a competitor question was asked: answered, or skipped in a session. A null in a template is neither. */
const wasAsked = (label: AnswerLabel, name: string) =>
  Object.hasOwn(label.competitors, name) && (label.competitors[name] !== null || label.labeledAt !== undefined);

/** Adds what was given to a label. An empty value never erases an answer, whoever gave it. */
function mergeLabel(current: AnswerLabel | undefined, change: AnswerLabel): AnswerLabel {
  if (!current) return change;
  const competitors = new Map(Object.entries(current.competitors).filter(([name]) => wasAsked(current, name)));
  for (const [name, named] of Object.entries(change.competitors)) if (named !== null || !competitors.has(name)) competitors.set(name, named);
  return { ...current, ...change, mentioned: change.mentioned ?? current.mentioned, competitors: Object.fromEntries(competitors) };
}

/** Adds changes to the labels, by id and field by field: what two sessions say about one answer is kept. */
export function mergeLabels(labels: VisibilityLabels, changed: AnswerLabel[], now = new Date()): VisibilityLabels {
  const byId = new Map(labels.labels.map((l) => [l.id, l]));
  for (const change of changed) byId.set(change.id, mergeLabel(byId.get(change.id), change));
  return { ...labels, updatedAt: now.toISOString(), labels: [...byId.values()] };
}

/**
 * Shows the answers still to label one at a time and records who they name. The verdict of the
 * matching is never shown: a label given after reading it would only confirm it.
 *
 * An answer is finished when the brand and every competitor have been asked about. A competitor
 * question that was skipped is stored as null, one that was never reached has no entry, or the null
 * of a template nobody has answered yet.
 */
export async function labelAnswers(
  report: VisibilityReport, existing: VisibilityLabels, io: LabelIO, options: LabelOptions = {},
): Promise<{ labels: VisibilityLabels; added: number; remaining: number }> {
  assertSameSubject(report, existing);
  const byId = new Map(existing.labels.map((l) => [l.id, l]));
  const names = reportCompetitors(report);
  const finished = (id: string) => {
    const label = byId.get(id);
    return Boolean(label) && label!.mentioned !== null && names.every((n) => wasAsked(label!, n));
  };
  const open = labelQueue(report, options.engines).filter(({ id }) => !finished(id));
  const todo = open.slice(0, options.limit);
  const brand = oneLine(report.brand);
  const seen = new Set<string>();

  const record = (id: string, answer: AnswerRecord, given: Partial<Pick<AnswerLabel, "mentioned" | "competitors">>) => {
    const change: AnswerLabel = { ...labelFor(id, answer), ...given, labeledAt: new Date().toISOString() };
    byId.set(id, mergeLabel(byId.get(id), change));
    io.save(change);
  };

  let at = 0;
  ask: while (at < todo.length) {
    const { id, answer } = todo[at];
    io.write(`\n${"-".repeat(72)}\nAnswer ${at + 1} of ${todo.length}  ${ENGINES[answer.engine].label}, run ${answer.run}\nQuestion: ${oneLine(answer.prompt)}\n\n${printable(answer.text).trim()}\n\n`);

    // The session stopped between the two questions last time: only the second one is left.
    const brandKnown = !seen.has(id) && (byId.get(id)?.mentioned ?? null) !== null;
    seen.add(id);
    let mentioned: boolean | "unsure" | undefined;
    while (!brandKnown && mentioned === undefined) {
      const typed = (await io.ask(`Does it name ${brand}? [y]es [n]o [u]nsure, [s]kip [b]ack [q]uit: `))?.trim().toLowerCase();
      if (typed === undefined || typed === "q") break ask;
      if (typed === "s") { at++; continue ask; }
      if (typed === "b") {
        if (at === 0) { io.write("This is the first answer.\n"); continue; }
        at--;
        continue ask;
      }
      if (typed === "y") mentioned = true;
      else if (typed === "n") mentioned = false;
      else if (typed === "u") mentioned = "unsure";
    }
    if (mentioned !== undefined) record(id, answer, { mentioned });

    if (names.length) {
      io.write(`\n${names.map((n, i) => `  ${i + 1}. ${oneLine(n)}`).join("\n")}\n`);
      while (true) {
        const typed = (await io.ask("Which of these does it name? Numbers separated by commas, 0 for none, [s]kip [b]ack [q]uit: "))?.trim().toLowerCase();
        if (typed === undefined || typed === "q") break ask;
        if (typed === "b") continue ask;
        if (typed === "s") {
          record(id, answer, { competitors: Object.fromEntries(names.map((n) => [n, null])) });
          break;
        }
        const picked = typed.split(/[\s,]+/).filter(Boolean).map(Number);
        const none = picked.length === 1 && picked[0] === 0;
        if (!picked.length || (!none && picked.some((n) => !Number.isInteger(n) || n < 1 || n > names.length))) continue;
        record(id, answer, { competitors: Object.fromEntries(names.map((n, i) => [n, picked.includes(i + 1)])) });
        break;
      }
    }
    at++;
  }
  const added = open.filter(({ id }) => finished(id)).length;
  return { labels: { ...existing, updatedAt: new Date().toISOString(), labels: [...byId.values()] }, added, remaining: open.length - added };
}

interface Decision { answer: LabelableAnswer; id: string; name: string; entity: "brand" | "competitor"; tool: boolean; label: boolean }

function score(decisions: Decision[]): MatchScore {
  const count = (tool: boolean, label: boolean) => decisions.filter((d) => d.tool === tool && d.label === label).length;
  const truePositives = count(true, true), falsePositives = count(true, false);
  const falseNegatives = count(false, true), trueNegatives = count(false, false);
  const n = decisions.length;
  return {
    labeled: n, truePositives, falsePositives, falseNegatives, trueNegatives,
    precision: wilson(truePositives, truePositives + falsePositives),
    recall: wilson(truePositives, truePositives + falseNegatives),
    agreement: wilson(truePositives + trueNegatives, n),
    toolRate: wilson(truePositives + falsePositives, n),
    labelRate: wilson(truePositives + falseNegatives, n),
  };
}

/** The part of the answer around the first of the names written as is, else its beginning. On one line. */
function excerpt(text: string, names: string[]): string {
  const line = oneLine(text);
  const chars = [...line];
  if (chars.length <= EXCERPT) return line;
  const found = names.map((name) => line.toLowerCase().indexOf(name.toLowerCase())).find((i) => i >= 0) ?? -1;
  const from = found < 0 ? 0 : Math.max(0, [...line.slice(0, found)].length - EXCERPT / 2);
  return `${from ? "..." : ""}${chars.slice(from, from + EXCERPT).join("").trim()}${from + EXCERPT < chars.length ? "..." : ""}`;
}

export interface EvaluateOptions {
  /**
   * Match the saved answers again with this config instead of reading the verdicts stored in
   * the report: the way to try new aliases without asking the engines again.
   */
  config?: VisibilityConfig;
  version?: string;
  now?: Date;
}

/** Pure: compares the matching with the labels. API engines and CLI agents are never pooled. */
export function evaluateLabels(report: VisibilityReport, labels: VisibilityLabels, options: EvaluateOptions = {}): LabelEvaluation {
  const { config } = options;
  assertSameSubject(report, labels);
  if (config && config.domain !== report.domain) throw new Error(`The config is for ${config.domain}, the report is for ${oneLine(report.domain)}.`);
  // The labels say who names this brand, whatever names the config looks for.
  const { brand } = report;
  const brandNames = config ? [config.brand, ...(config.aliases ?? []), brand] : [brand];
  const names = config ? uniqueNames(config.competitors) : reportCompetitors(report);
  const queue = labelQueue(report);
  const byId = new Map(labels.labels.map((l) => [l.id, l]));
  const verdict = (answer: LabelableAnswer): AnswerAnalysis | undefined => config
    ? analyzeAnswer({ text: answer.text, citations: answer.citations ?? [], sources: answer.sources ?? [] }, config, {
      prompt: answer.prompt, citationsConsulted: ENGINES[answer.engine].kind !== "cli",
    })
    : answer.analysis;

  const decisions: Decision[] = [];
  const ignoredNames = new Set<string>();
  let labeled = 0, unsure = 0;
  for (const { id, answer } of queue) {
    const label = byId.get(id);
    const analysis = label && verdict(answer);
    if (!label || !analysis) continue;
    if (label.mentioned === "unsure") unsure++;
    if (typeof label.mentioned === "boolean") {
      labeled++;
      decisions.push({ answer, id, name: brand, entity: "brand", tool: analysis.mentioned, label: label.mentioned });
    }
    for (const [name, named] of Object.entries(label.competitors)) if (named !== null && !names.includes(name)) ignoredNames.add(name);
    for (const name of names) {
      const named = Object.hasOwn(label.competitors, name) ? label.competitors[name] : null;
      if (named !== null) decisions.push({ answer, id, name, entity: "competitor", tool: analysis.competitorsMentioned.includes(name), label: named });
    }
  }

  const answerIds = new Set(queue.map(({ id }) => id));
  const engines = report.engines.map((e) => e.id);
  return {
    tool: "geocheck", kind: "visibility-eval", version: options.version ?? "unknown", createdAt: (options.now ?? new Date()).toISOString(),
    brand, domain: report.domain, reportDate: report.createdAt, reportVersion: report.version,
    matching: config ? "config" : "report",
    ...(config ? { configBrand: config.brand } : {}),
    counts: {
      answers: queue.length, labeled, unsure,
      unmatched: labels.labels.filter((l) => l.mentioned !== null && !answerIds.has(l.id)).length,
    },
    ignoredNames: [...ignoredNames],
    channels: CHANNELS.flatMap((channel) => {
      const own = decisions.filter((d) => ENGINES[d.answer.engine].kind === channel);
      if (!own.length) return [];
      const brandDecisions = own.filter((d) => d.entity === "brand");
      return [{
        channel, brand: score(brandDecisions),
        byEngine: Object.fromEntries(engines.flatMap((id) => {
          const mine = brandDecisions.filter((d) => d.answer.engine === id);
          return mine.length ? [[id, score(mine)]] : [];
        })),
        competitors: names.flatMap((name) => {
          const mine = own.filter((d) => d.entity === "competitor" && d.name === name);
          return mine.length ? [{ name, ...score(mine) }] : [];
        }),
      }];
    }),
    disagreements: decisions.filter((d) => d.tool !== d.label).map(({ answer, id, name, entity, tool }): LabelDisagreement => ({
      id, engine: answer.engine, prompt: answer.prompt, run: answer.run, name, entity,
      error: tool ? "false-match" : "missed", excerpt: excerpt(answer.text, entity === "brand" ? brandNames : [name]),
    })),
  };
}
