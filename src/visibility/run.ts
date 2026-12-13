import { analyzeAnswer, summarize } from "./analyze.js";
import { detectCliVersion, type SpawnCli } from "./cli-engines.js";
import { computePanelHash, normalizeVisibilityConfig, resolvePanel } from "./config.js";
import { askEngine, ENGINES, EngineError, resolveLocationMode, type AskOptions } from "./engines.js";
import { openVisibilityStore, type OpenVisibilityStoreOptions } from "./store.js";
import type {
  AnswerRecord, EngineAnswer, EngineFingerprint, EngineId, ResolvedPrompt, StoredVisibilityRecord,
  VisibilityConfig, VisibilityJobKey, VisibilityManifest, VisibilityReport, VisibilityRunCounts, VisibilityStore,
} from "./types.js";

export interface VisibilityOptions {
  config: VisibilityConfig;
  /** Engines to ask, each with its API key. A `cliVersion` that is present is trusted, even when undefined: the CLI is not probed. */
  engines: { id: EngineId; apiKey: string; model?: string; cliVersion?: string }[];
  /** How many times each question is asked per engine (answers vary between runs). */
  runs?: number;
  concurrency?: number;
  timeoutMs?: number;
  fetchImpl?: typeof globalThis.fetch;
  /** Retries for rate limits and network errors (default 0 to avoid blind re-billing). */
  retries?: number;
  retryDelayMs?: number;
  version?: string;
  onProgress?: (done: number, total: number, record: AnswerRecord) => void;
  /** Replaceable for tests. */
  ask?: (engine: EngineId, options: AskOptions) => Promise<EngineAnswer>;
  /** Replaceable for tests (CLI engine invocation and --version probe). */
  spawnCli?: SpawnCli;
  /** Directory for atomic, resumable persistence (`--dir`). */
  dir?: string;
  /** Replaceable store options for tests. */
  storeOptions?: OpenVisibilityStoreOptions;
  /** Maximum total call attempts (including retries and multi-turn continuations) for this invocation. */
  maxCalls?: number;
  /** Re-run previously failed or interrupted (`error` / `pending`) slots when resuming `--dir`. */
  retryErrors?: boolean;
  now?: () => Date;
  /**
   * Stop asking: no new request starts after an abort, requests already sent finish
   * and are kept. An answer that still needed another request (`pause_turn`) is
   * recorded as an error, because its first part was billed. The report covers the
   * answers collected so far.
   */
  signal?: AbortSignal;
}

/** Thrown when not a single answer could be collected: nothing was measured. */
export class NothingMeasuredError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Job {
  index: number;
  prompt: ResolvedPrompt;
  engine: EngineId;
  apiKey: string;
  run: number;
  key: VisibilityJobKey;
}

function recordFromCompleted(
  job: Job,
  answer: EngineAnswer,
  config: VisibilityConfig,
): AnswerRecord {
  return {
    prompt: job.prompt.text,
    promptId: job.prompt.id,
    promptKind: job.prompt.kind,
    engine: job.engine,
    model: answer.model,
    ...(answer.actualModel ? { actualModel: answer.actualModel } : {}),
    run: job.run,
    ok: true,
    state: "completed",
    ...(answer.httpCalls !== undefined ? { httpCalls: answer.httpCalls } : {}),
    text: answer.text,
    citations: answer.citations,
    sources: answer.sources,
    analysis: analyzeAnswer(answer, config, {
      prompt: job.prompt.text,
      citationsConsulted: ENGINES[job.engine]?.kind !== "cli",
    }),
  };
}

function recordFromStored(
  job: Job,
  stored: StoredVisibilityRecord,
  requestedModel: string,
  config: VisibilityConfig,
): AnswerRecord {
  if (stored.state === "completed") return recordFromCompleted(job, stored.answer, config);
  if (stored.state === "rate_limited") {
    return {
      prompt: job.prompt.text,
      promptId: job.prompt.id,
      promptKind: job.prompt.kind,
      engine: job.engine,
      model: requestedModel,
      run: job.run,
      ok: false,
      state: "rate_limited",
      error: stored.error,
      ...(stored.retryAt ? { retryAt: stored.retryAt } : {}),
    };
  }
  if (stored.state === "pending") {
    return {
      prompt: job.prompt.text,
      promptId: job.prompt.id,
      promptKind: job.prompt.kind,
      engine: job.engine,
      model: requestedModel,
      run: job.run,
      ok: false,
      state: "pending",
      error: "interrupted while pending (not auto-retried; pass --retry-errors to re-run)",
    };
  }
  return {
    prompt: job.prompt.text,
    promptId: job.prompt.id,
    promptKind: job.prompt.kind,
    engine: job.engine,
    model: requestedModel,
    run: job.run,
    ok: false,
    state: "error",
    error: stored.error,
  };
}

/** Ask every question to every engine `runs` times and summarize what came back. */
export async function runVisibility(o: VisibilityOptions): Promise<VisibilityReport> {
  const runs = o.runs ?? 1;
  if (!Number.isInteger(runs) || runs <= 0) throw new Error(`runs must be a positive integer, got ${runs}`);
  if (o.maxCalls !== undefined && (!Number.isInteger(o.maxCalls) || o.maxCalls <= 0)) {
    throw new Error(`maxCalls must be a positive integer, got ${o.maxCalls}`);
  }
  // Normalize once so hashing, provider requests, analysis and report rows use identical canonical data.
  const config = normalizeVisibilityConfig(o.config);
  const panel = resolvePanel(config);
  const panelHash = computePanelHash(config);
  const ask = o.ask ?? askEngine;
  const retries = o.retries ?? 0;
  const retryDelay = o.retryDelayMs ?? 2000;
  const now = o.now ?? (() => new Date());

  const models = new Map<EngineId, string>(
    o.engines.map((e) => [e.id, e.model ?? config.models?.[e.id] ?? ENGINES[e.id].defaultModel]),
  );
  const locationInfo = new Map(o.engines.map((e) => [e.id, resolveLocationMode(e.id, config.location)]));

  const cliVersions = new Map<EngineId, string | undefined>();
  for (const e of o.engines) {
    if ("cliVersion" in e) {
      cliVersions.set(e.id, e.cliVersion);
    } else if (ENGINES[e.id].kind === "cli" && (!o.ask || o.spawnCli)) {
      cliVersions.set(e.id, await detectCliVersion(e.id as "codex" | "claude-code", o.spawnCli));
    }
  }

  const fingerprints: EngineFingerprint[] = o.engines.map((e) => {
    const cliVersion = cliVersions.get(e.id);
    return {
      id: e.id,
      kind: ENGINES[e.id].kind,
      requestedModel: models.get(e.id)!,
      locationMode: locationInfo.get(e.id)!.mode,
      ...(cliVersion ? { cliVersion } : {}),
    };
  });

  const expectedManifest: VisibilityManifest = {
    schemaVersion: 1,
    panelHash,
    ...(config.panelVersion ? { panelVersion: config.panelVersion } : {}),
    runs,
    engines: fingerprints,
  };

  let store: VisibilityStore | undefined;
  if (o.dir) {
    store = await openVisibilityStore(o.dir, expectedManifest, { now, ...o.storeOptions });
  }

  try {
    const jobs: Job[] = [];
    for (let run = 1; run <= runs; run++) {
      for (const prompt of panel) {
        for (const e of o.engines) {
          jobs.push({
            index: jobs.length,
            prompt,
            engine: e.id,
            apiKey: e.apiKey,
            run,
            key: { engine: e.id, promptId: prompt.id, run },
          });
        }
      }
    }

    const slots: (AnswerRecord | undefined)[] = new Array(jobs.length);
    const pausedEngines = new Set<EngineId>();
    let next = 0;
    let done = 0;
    let callsUsed = 0;
    let pendingReservations = 0;
    let reservationWaiters: (() => void)[] = [];
    let stoppedByCap = false;
    let skippedByCap = 0;
    let deferredByRateLimit = 0;
    let fatalError: unknown = null;

    const notifyReservationChange = (): void => {
      if (!reservationWaiters.length) return;
      const waiters = reservationWaiters;
      reservationWaiters = [];
      for (const resolve of waiters) resolve();
    };

    const waitForReservationChange = (): Promise<void> =>
      new Promise((resolve) => {
        reservationWaiters.push(resolve);
      });

    const reservePendingCall = (): boolean => {
      if (o.maxCalls !== undefined && callsUsed >= o.maxCalls) return false;
      callsUsed++;
      pendingReservations++;
      return true;
    };

    const commitPendingCall = (): void => {
      pendingReservations = Math.max(0, pendingReservations - 1);
      notifyReservationChange();
    };

    const releasePendingCall = (): void => {
      callsUsed = Math.max(0, callsUsed - 1);
      pendingReservations = Math.max(0, pendingReservations - 1);
      notifyReservationChange();
    };

    const reserveImmediateCall = (): boolean => {
      if (o.maxCalls !== undefined && callsUsed >= o.maxCalls) return false;
      callsUsed++;
      return true;
    };

    const tryAcquirePendingCall = async (engine: EngineId): Promise<"acquired" | "cap" | "stopped" | "paused"> => {
      while (true) {
        if (fatalError || o.signal?.aborted) return "stopped";
        if (pausedEngines.has(engine)) return "paused";
        if (reservePendingCall()) return "acquired";
        // Wait while another worker's unstarted reservation might still be released before capping this slot.
        if (pendingReservations > 0) {
          await waitForReservationChange();
          continue;
        }
        stoppedByCap = true;
        return "cap";
      }
    };

    const tryAcquireImmediateCall = async (engine: EngineId): Promise<boolean> => {
      while (true) {
        if (fatalError || o.signal?.aborted || pausedEngines.has(engine)) return false;
        if (reserveImmediateCall()) return true;
        if (pendingReservations > 0) {
          await waitForReservationChange();
          continue;
        }
        stoppedByCap = true;
        return false;
      }
    };

    const emitRecord = (job: Job, record: AnswerRecord) => {
      slots[job.index] = record;
      o.onProgress?.(++done, jobs.length, record);
    };

    const restoreUnstartedSlot = async (job: Job, existing: StoredVisibilityRecord | undefined) => {
      if (!store) return;
      if (existing) await store.write(existing);
      else await store.remove(job.key);
    };

    async function worker(): Promise<void> {
      while (!fatalError && !o.signal?.aborted) {
        const index = next++;
        if (index >= jobs.length) break;
        const job = jobs[index];
        const requestedModel = models.get(job.engine)!;

        try {
          const existing = store ? await store.read(job.key) : undefined;
          if (existing?.state === "completed") {
            emitRecord(job, recordFromStored(job, existing, requestedModel, config));
            continue;
          }
          if ((existing?.state === "error" || existing?.state === "pending") && !o.retryErrors) {
            emitRecord(job, recordFromStored(job, existing, requestedModel, config));
            continue;
          }

          const acquired = await tryAcquirePendingCall(job.engine);
          if (acquired === "stopped") break;
          if (acquired === "paused") {
            deferredByRateLimit++;
            if (existing) emitRecord(job, recordFromStored(job, existing, requestedModel, config));
            continue;
          }
          if (acquired === "cap") {
            skippedByCap++;
            if (existing) emitRecord(job, recordFromStored(job, existing, requestedModel, config));
            continue;
          }

          if (store) {
            try {
              await store.write({ ...job.key, state: "pending", updatedAt: now().toISOString() });
            } catch (err) {
              releasePendingCall();
              fatalError ??= err;
              notifyReservationChange();
              break;
            }
          }
          // Recheck stop conditions right before provider dispatch: everything above was awaited.
          if (fatalError || o.signal?.aborted || pausedEngines.has(job.engine)) {
            releasePendingCall();
            const paused = pausedEngines.has(job.engine) && !fatalError;
            await restoreUnstartedSlot(job, existing).catch((err) => {
              if (!fatalError) fatalError = err;
            });
            if (paused) {
              deferredByRateLimit++;
              if (existing) emitRecord(job, recordFromStored(job, existing, requestedModel, config));
              continue;
            }
            break;
          }
          commitPendingCall();

          // Track calls strictly per job using successful synchronous reservations.
          let jobCalls = 1;
          // Preserve billing uncertainty across retries AND across invocations:
          // a slot previously stored as error/pending can never downgrade back to auto-resumable rate_limited.
          let slotUncertainOrBilled = existing?.state === "error" || existing?.state === "pending";
          let record: AnswerRecord;
          let storedRecord: StoredVisibilityRecord;

          const reserveContinuation = async (): Promise<boolean> => {
            if (!(await tryAcquireImmediateCall(job.engine))) return false;
            jobCalls++;
            return true;
          };

          for (let attempt = 0; ; attempt++) {
            try {
              const answer = await ask(job.engine, {
                prompt: job.prompt.text,
                model: requestedModel,
                apiKey: job.apiKey,
                location: config.location,
                fetchImpl: o.fetchImpl,
                timeoutMs: o.timeoutMs,
                spawnCli: o.spawnCli,
                reserveContinuation,
                stopped: () => Boolean(o.signal?.aborted),
              });

              if (!answer.text || !answer.text.trim()) {
                const errMsg = "empty answer";
                record = {
                  prompt: job.prompt.text,
                  promptId: job.prompt.id,
                  promptKind: job.prompt.kind,
                  engine: job.engine,
                  model: answer.model,
                  ...(answer.actualModel ? { actualModel: answer.actualModel } : {}),
                  run: job.run,
                  ok: false,
                  state: "error",
                  error: errMsg,
                  httpCalls: jobCalls,
                };
                storedRecord = { ...job.key, state: "error", error: errMsg, updatedAt: now().toISOString() };
              } else {
                const normalizedAnswer: EngineAnswer = {
                  ...answer,
                  httpCalls: jobCalls,
                };
                record = recordFromCompleted(job, normalizedAnswer, config);
                storedRecord = { ...job.key, state: "completed", answer: normalizedAnswer, updatedAt: now().toISOString() };
              }
              break;
            } catch (e) {
              const engineErr = e instanceof EngineError ? e : undefined;
              const retryable = engineErr ? engineErr.retryable : false;
              const partialBilling = engineErr ? engineErr.partialBilling : false;
              const attemptWasCleanRateLimit = engineErr?.code === "rate_limit" && !partialBilling;
              if (!attemptWasCleanRateLimit) slotUncertainOrBilled = true;

              const canRetry =
                retryable &&
                !partialBilling &&
                attempt < retries &&
                !fatalError &&
                !pausedEngines.has(job.engine);

              if (canRetry) {
                const retryStatus = await tryAcquirePendingCall(job.engine);
                if (retryStatus === "acquired") {
                  jobCalls++;
                  await sleep(retryDelay * (attempt + 1) ** 2);
                  if (!fatalError && !o.signal?.aborted && !pausedEngines.has(job.engine)) {
                    commitPendingCall();
                    continue;
                  }
                  // Stop condition arrived during retry backoff: cancel reservation and settle without dispatching.
                  releasePendingCall();
                  jobCalls--;
                }
              }

              const message = (e as Error).message;
              const isCleanRateLimit = attemptWasCleanRateLimit && !slotUncertainOrBilled;
              if (isCleanRateLimit) {
                if (store) {
                  pausedEngines.add(job.engine);
                  notifyReservationChange();
                }
                record = {
                  prompt: job.prompt.text,
                  promptId: job.prompt.id,
                  promptKind: job.prompt.kind,
                  engine: job.engine,
                  model: requestedModel,
                  run: job.run,
                  ok: false,
                  state: "rate_limited",
                  error: message,
                  ...(engineErr.retryAt ? { retryAt: engineErr.retryAt } : {}),
                  httpCalls: jobCalls,
                };
                storedRecord = {
                  ...job.key,
                  state: "rate_limited",
                  error: message,
                  ...(engineErr.retryAt ? { retryAt: engineErr.retryAt } : {}),
                  updatedAt: now().toISOString(),
                };
              } else {
                record = {
                  prompt: job.prompt.text,
                  promptId: job.prompt.id,
                  promptKind: job.prompt.kind,
                  engine: job.engine,
                  model: requestedModel,
                  run: job.run,
                  ok: false,
                  state: "error",
                  error: message,
                  httpCalls: jobCalls,
                };
                storedRecord = { ...job.key, state: "error", error: message, updatedAt: now().toISOString() };
              }
              break;
            }
          }

          if (store) {
            await store.write(storedRecord);
          }
          emitRecord(job, record);
        } catch (err) {
          fatalError ??= err;
          notifyReservationChange();
          break;
        }
      }
    }

    const defaultConcurrency = o.engines.some((e) => ENGINES[e.id].kind === "cli") ? 1 : 3;
    const workerCount = Math.max(1, Math.min(o.concurrency ?? defaultConcurrency, jobs.length));
    await Promise.all(Array.from({ length: workerCount }, worker));

    if (fatalError) throw fatalError;

    // A stop ends the loop before the answers saved by an earlier invocation are all read: the report still needs them.
    if (o.signal?.aborted && store) {
      for (const job of jobs) {
        if (slots[job.index]) continue;
        const existing = await store.read(job.key);
        if (existing) emitRecord(job, recordFromStored(job, existing, models.get(job.engine)!, config));
      }
    }

    const results = slots.filter((r): r is AnswerRecord => r !== undefined);
    const counts: VisibilityRunCounts = {
      planned: jobs.length,
      attempted: results.length,
      completed: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok && r.state !== "rate_limited" && r.state !== "pending").length,
      rateLimited: results.filter((r) => r.state === "rate_limited").length,
      pending: results.filter((r) => r.state === "pending").length,
      skippedByCap,
      deferredByRateLimit,
      httpCalls: callsUsed,
      stoppedByCap,
      hasStore: Boolean(store),
    };

    if (!results.some((r) => r.ok)) {
      const reasons: string[] = [];
      if (counts.rateLimited) reasons.push(`${counts.rateLimited} rate-limited`);
      if (counts.pending) reasons.push(`${counts.pending} pending`);
      if (counts.stoppedByCap) reasons.push(`stopped by --max-calls`);
      if (o.signal?.aborted) reasons.push("stopped on request");
      const detail = [...new Set(results.map((r) => `${r.engine}: ${r.error}`))].slice(0, 4).join("; ");
      const prefix = reasons.length ? ` (${reasons.join(", ")})` : "";
      throw new NothingMeasuredError(`No engine answered, so nothing was measured${prefix}. ${detail}`.trim());
    }

    const engineIds = o.engines.map((e) => e.id);
    const manifestSnapshot = store?.manifest;
    const reportPanelVersion = manifestSnapshot?.panelVersion ?? config.panelVersion;

    return {
      tool: "geocheck",
      kind: "visibility",
      version: o.version ?? "0.0.0",
      createdAt: now().toISOString(),
      brand: config.brand,
      domain: config.domain,
      ...(config.domains?.length ? { domains: config.domains } : {}),
      ...(config.language ? { language: config.language } : {}),
      ...(reportPanelVersion ? { panelVersion: reportPanelVersion } : {}),
      panelHash,
      ...(config.panel ? { panel: config.panel } : {}),
      runs,
      ...(config.location ? { location: config.location } : {}),
      engines: engineIds.map((id) => {
        const requestedModel = models.get(id)!;
        const manifestEngine = manifestSnapshot?.engines.find((e) => e.id === id);
        const observedModels = manifestEngine?.actualModels ?? [
          ...new Set(results.filter((r) => r.engine === id && r.ok && r.actualModel).map((r) => r.actualModel!)),
        ];
        const used = results.find((r) => r.engine === id && r.ok)?.model ?? observedModels[0] ?? requestedModel;
        const cliVersion = manifestEngine?.cliVersion ?? cliVersions.get(id);
        const loc = locationInfo.get(id)!;
        return {
          id,
          model: used,
          requestedModel,
          ...(observedModels.length ? { actualModels: observedModels } : {}),
          ...(cliVersion ? { cliVersion } : {}),
          locationMode: loc.mode,
          ...(loc.note ? { note: loc.note } : {}),
        };
      }),
      prompts: config.prompts,
      counts,
      results,
      summary: summarize(results, config, engineIds),
    };
  } finally {
    await store?.close();
  }
}

/** Number of API calls a run will make, for a dry run or a cost estimate. */
export function plannedCalls(config: VisibilityConfig, engines: number, runs: number): number {
  return config.prompts.length * engines * runs;
}
