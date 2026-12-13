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

/** Names of the competitors the report looked for. Before 0.3.0 one could have a site and no name: it is left out. */
export function reportCompetitors(report: VisibilityReport): string[] {
  return (report.summary.competitors ?? []).map((c) => c.name).filter(Boolean);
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

function assertSameDomain(report: VisibilityReport, other: { domain: string }, what: string): void {
  if (other.domain !== report.domain) throw new Error(`The ${what} is for ${other.domain}, the report is for ${report.domain}.`);
}

/** Keeps line breaks and tabs, drops the control characters an answer could use to drive the terminal. */
export function printable(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
}

export interface LabelIO {
  /** Shows a question and resolves with the typed line, or null when the input is closed. */
  ask(question: string): Promise<string | null>;
  write(text: string): void;
  /** Called after every label, so stopping at any point loses nothing. */
  save(labels: VisibilityLabels): void;
}

export interface LabelOptions {
  engines?: EngineId[];
  /** Stop after this many answers. */
  limit?: number;
}

/**
 * Shows the unlabelled answers one at a time and records who they name. The verdict of the
 * matching is never shown: a label given after reading it would only confirm it.
 */
export async function labelAnswers(
  report: VisibilityReport, existing: VisibilityLabels, io: LabelIO, options: LabelOptions = {},
): Promise<{ labels: VisibilityLabels; added: number; remaining: number }> {
  assertSameDomain(report, existing, "labels file");
  const queue = labelQueue(report, options.engines);
  const byId = new Map(existing.labels.map((l) => [l.id, l]));
  const open = queue.filter(({ id }) => (byId.get(id)?.mentioned ?? null) === null);
  const todo = open.slice(0, options.limit);
  const names = reportCompetitors(report);
  const brand = printable(report.brand);
  const done = new Set<string>();

  const snapshot = (): VisibilityLabels => ({ ...existing, updatedAt: new Date().toISOString(), labels: [...byId.values()] });
  const record = (id: string, answer: AnswerRecord, given: Pick<AnswerLabel, "mentioned" | "competitors">) => {
    byId.set(id, { ...labelFor(id, answer), ...byId.get(id), ...given, labeledAt: new Date().toISOString() });
    done.add(id);
    io.save(snapshot());
  };

  let at = 0;
  ask: while (at < todo.length) {
    const { id, answer } = todo[at];
    io.write(`\n${"-".repeat(72)}\nAnswer ${at + 1} of ${todo.length}  ${ENGINES[answer.engine].label}, run ${answer.run}\nQuestion: ${printable(answer.prompt)}\n\n${printable(answer.text).trim()}\n\n`);

    let mentioned: boolean | "unsure" | undefined;
    while (mentioned === undefined) {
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
    record(id, answer, { mentioned, competitors: {} });

    if (names.length) {
      io.write(`\n${names.map((n, i) => `  ${i + 1}. ${printable(n)}`).join("\n")}\n`);
      while (true) {
        const typed = (await io.ask("Which of these does it name? Numbers separated by commas, 0 for none, [s]kip [b]ack [q]uit: "))?.trim().toLowerCase();
        if (typed === undefined || typed === "q") break ask;
        if (typed === "b") continue ask;
        if (typed === "s") break;
        const picked = typed.split(/[\s,]+/).filter(Boolean).map(Number);
        const none = picked.length === 1 && picked[0] === 0;
        if (!picked.length || (!none && picked.some((n) => !Number.isInteger(n) || n < 1 || n > names.length))) continue;
        record(id, answer, { mentioned, competitors: Object.fromEntries(names.map((n, i) => [n, picked.includes(i + 1)])) });
        break;
      }
    }
    at++;
  }
  return { labels: snapshot(), added: done.size, remaining: open.length - done.size };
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

/** The part of the answer around the name when it is written as is, else its beginning. On one line. */
function excerpt(text: string, name: string): string {
  const line = printable(text).replace(/\s+/g, " ").trim();
  const chars = [...line];
  if (chars.length <= EXCERPT) return line;
  const found = line.toLowerCase().indexOf(name.toLowerCase());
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
  assertSameDomain(report, labels, "labels file");
  if (config) assertSameDomain(report, config, "config");
  const brand = config?.brand ?? report.brand;
  const names = config ? (config.competitors ?? []).map((c) => c.name).filter(Boolean) : reportCompetitors(report);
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
      error: tool ? "false-match" : "missed", excerpt: excerpt(answer.text, name),
    })),
  };
}
