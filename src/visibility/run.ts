import { analyzeAnswer, summarize } from "./analyze.js";
import { askEngine, ENGINES, EngineError, type AskOptions } from "./engines.js";
import type { AnswerRecord, EngineAnswer, EngineId, VisibilityConfig, VisibilityReport } from "./types.js";

export interface VisibilityOptions {
  config: VisibilityConfig;
  /** Engines to ask, each with its API key. */
  engines: { id: EngineId; apiKey: string; model?: string }[];
  /** How many times each question is asked per engine (answers vary between runs). */
  runs?: number;
  concurrency?: number;
  timeoutMs?: number;
  fetchImpl?: typeof globalThis.fetch;
  /** Retries for rate limits and network errors (default 2). */
  retries?: number;
  retryDelayMs?: number;
  version?: string;
  onProgress?: (done: number, total: number, record: AnswerRecord) => void;
  /** Replaceable for tests. */
  ask?: (engine: EngineId, options: AskOptions) => Promise<EngineAnswer>;
  now?: () => Date;
}

/** Thrown when not a single answer could be collected: nothing was measured. */
export class NothingMeasuredError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Ask every question to every engine `runs` times and summarize what came back. */
export async function runVisibility(o: VisibilityOptions): Promise<VisibilityReport> {
  const runs = o.runs ?? 1;
  const ask = o.ask ?? askEngine;
  const retries = o.retries ?? 2;
  const retryDelay = o.retryDelayMs ?? 2000;
  const models = new Map(o.engines.map((e) => [e.id, e.model ?? o.config.models?.[e.id] ?? ENGINES[e.id].defaultModel]));
  const jobs: { prompt: string; engine: EngineId; apiKey: string; run: number }[] = [];
  for (let run = 1; run <= runs; run++) {
    for (const prompt of o.config.prompts) for (const e of o.engines) jobs.push({ prompt, engine: e.id, apiKey: e.apiKey, run });
  }

  const results: AnswerRecord[] = new Array(jobs.length);
  let next = 0, done = 0;
  async function worker(): Promise<void> {
    while (next < jobs.length) {
      const index = next++;
      const job = jobs[index];
      const model = models.get(job.engine)!;
      let record: AnswerRecord;
      for (let attempt = 0; ; attempt++) {
        try {
          const answer = await ask(job.engine, { prompt: job.prompt, model, apiKey: job.apiKey, location: o.config.location, fetchImpl: o.fetchImpl, timeoutMs: o.timeoutMs });
          record = { prompt: job.prompt, engine: job.engine, model: answer.model, run: job.run, ok: true, text: answer.text, citations: answer.citations, sources: answer.sources,
            analysis: analyzeAnswer(answer, o.config) };
          if (!answer.text) record = { prompt: job.prompt, engine: job.engine, model: answer.model, run: job.run, ok: false, error: "empty answer" };
          break;
        } catch (e) {
          const retryable = e instanceof EngineError ? e.retryable : false;
          if (retryable && attempt < retries) {
            await sleep(retryDelay * (attempt + 1) ** 2);
            continue;
          }
          record = { prompt: job.prompt, engine: job.engine, model, run: job.run, ok: false, error: (e as Error).message };
          break;
        }
      }
      results[index] = record;
      o.onProgress?.(++done, jobs.length, record);
    }
  }
  const defaultConcurrency = o.engines.some((e) => ENGINES[e.id].kind === "cli") ? 1 : 3;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.concurrency ?? defaultConcurrency, jobs.length)) }, worker));

  if (!results.some((r) => r.ok)) {
    const errors = [...new Set(results.map((r) => `${r.engine}: ${r.error}`))].slice(0, 4).join("; ");
    throw new NothingMeasuredError(`No engine answered, so nothing was measured. ${errors}`);
  }
  const engineIds = o.engines.map((e) => e.id);
  return {
    tool: "geocheck",
    kind: "visibility",
    version: o.version ?? "0.0.0",
    createdAt: (o.now?.() ?? new Date()).toISOString(),
    brand: o.config.brand,
    domain: o.config.domain,
    runs,
    ...(o.config.location ? { location: o.config.location } : {}),
    engines: engineIds.map((id) => {
      const used = results.find((r) => r.engine === id && r.ok)?.model ?? models.get(id)!;
      const note = o.config.location ? ENGINES[id].locationNote : undefined;
      return note ? { id, model: used, note } : { id, model: used };
    }),
    prompts: o.config.prompts,
    results,
    summary: summarize(results, o.config, engineIds),
  };
}

/** Number of API calls a run will make, for a dry run or a cost estimate. */
export function plannedCalls(config: VisibilityConfig, engines: number, runs: number): number {
  return config.prompts.length * engines * runs;
}
