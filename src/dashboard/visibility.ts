/**
 * The AI visibility API of `geocheck serve`: plan, run, stop, resume, import and
 * history of `geocheck visibility` measurements. Shapes are in `contract.ts`.
 *
 * On disk, under `<history dir>/visibility`:
 *   <id>.json        the measurement (report, config and settings)
 *   <id>.meta.json   its history entry
 *   runs/<id>/       the resumable answer store of a run that is not complete
 * Answers cost money or subscription quota, so nothing here is pruned automatically.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { computePanelHash, ENGINE_IDS, readVisibilityConfig } from "../visibility/config.js";
import { engineKey, ENGINES, maxRequestsPerAnswer, resolveLocationMode } from "../visibility/engines.js";
import { engineMissing, engineReady } from "../visibility/ready.js";
import { NothingMeasuredError, plannedCalls, runVisibility } from "../visibility/run.js";
import type { EngineId, VisibilityConfig, VisibilityReport } from "../visibility/types.js";
import type {
  ApiError, PlanVisibilityRequest, StartVisibilityRequest, VisibilityEngineInfo, VisibilityHistoryEntry, VisibilityPlan,
  VisibilityProgress, VisibilityRun, VisibilityRunning,
} from "./contract.js";
import { emitEvent, ID_RE, newRunId, readBody, requireJson, sendError, sendJson, streamRun, type LiveRun } from "./http.js";
import { channelViews, compareWithPrevious, historyEntry, missingByEngine, readVisibilityReport, resumableCalls, resumableRequests } from "./visibility-view.js";

const MAX_CONFIG = 256 * 1024;
const MAX_IMPORT = 64 * 1024 * 1024;
const MAX_RUNS = 10;
/** Plans kept in memory. The oldest go first: starting one that is gone asks to check the calls again. */
const MAX_PLANS = 50;

export interface VisibilityApiOptions {
  /** Where measurements are stored. */
  dir: string;
  version?: string;
  log?: (line: string) => void;
  /** Injected for tests. */
  run?: typeof runVisibility;
  /** Injected for tests: whether an engine can be asked from this machine. */
  ready?: (engine: EngineId) => boolean;
}

export interface VisibilityApi {
  /** Answers a request under /api/visibility. False when the path is not one of its routes. */
  handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean>;
  /** Stops every run and resolves once the calls already sent are saved. */
  close(): Promise<void>;
}

interface Settings {
  config: VisibilityConfig;
  engines: EngineId[];
  runs: number;
}

/** A plan shown to the user: what it starts can no longer change. */
interface Planned {
  settings: Settings;
  plan: VisibilityPlan;
  /** The run it started. A plan starts only one. */
  runId?: string;
}

/** What `<id>.json` holds. */
interface Saved extends Partial<Settings> {
  id: string;
  source: VisibilityRun["source"];
  report: VisibilityReport;
}

interface Run extends LiveRun<VisibilityProgress> {
  brand: string;
  total: number;
  stop: AbortController;
  settled: Promise<void>;
}

/** Versions of the CLI engines that are not asked again, as the first part of the run saw them. */
type CliVersions = Map<EngineId, string | undefined>;

const modelFor = (config: VisibilityConfig, id: EngineId) => config.models?.[id] ?? ENGINES[id].defaultModel;

/** Validates a plan request. Throws a user-readable Error. */
export function parseVisibilityRequest(raw: unknown, ready: (engine: EngineId) => boolean = engineReady): Settings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Send a JSON object with a config and the engines to ask.");
  const r = raw as Partial<Record<keyof PlanVisibilityRequest, unknown>>;
  const config = readVisibilityConfig(r.config);
  if (!Array.isArray(r.engines) || !r.engines.length) throw new Error("Choose at least one AI engine.");
  const engines = [...new Set(r.engines)] as EngineId[];
  const unknown = engines.filter((e) => !ENGINE_IDS.includes(e));
  if (unknown.length) throw new Error(`Unknown engine: ${unknown.join(", ")}. Engines: ${ENGINE_IDS.join(", ")}.`);
  const missing = engines.filter((e) => !ready(e));
  if (missing.length) throw new Error(missing.map((e) => `${e}: ${engineMissing(e)}.`).join(" "));
  const runs = r.runs === undefined ? 1 : Number(r.runs);
  if (!Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS) throw new Error(`Times per question must be a whole number between 1 and ${MAX_RUNS}.`);
  return { config, engines, runs };
}

function planFor({ config, engines, runs }: Settings): VisibilityPlan {
  return {
    id: randomBytes(16).toString("hex"),
    calls: plannedCalls(config, engines.length, runs),
    maxRequests: engines.reduce((sum, id) => sum + plannedCalls(config, 1, runs) * maxRequestsPerAnswer(id), 0),
    questions: config.prompts.length,
    runs,
    panelHash: computePanelHash(config),
    engines: engines.map((id) => {
      const { note } = resolveLocationMode(id, config.location);
      return { id, kind: ENGINES[id].kind, label: ENGINES[id].label, model: modelFor(config, id), ...(note ? { note } : {}) };
    }),
  };
}

class Measurements {
  constructor(private dir: string) {}

  storeDir(id: string): string { return join(this.dir, "runs", id); }

  save(saved: Saved): void {
    mkdirSync(this.dir, { recursive: true });
    this.write(`${saved.id}.json`, saved);
    this.write(`${saved.id}.meta.json`, historyEntry(saved.id, saved.source, saved.report));
  }

  /** Replaces a file in one step: resuming must never leave a half-written measurement. */
  private write(name: string, value: unknown): void {
    const file = join(this.dir, name);
    writeFileSync(`${file}.tmp`, JSON.stringify(value));
    renameSync(`${file}.tmp`, file);
  }

  /** Newest first by measurement date: resuming a run moves its date, not its id. */
  list(): VisibilityHistoryEntry[] {
    if (!existsSync(this.dir)) return [];
    const ids = readdirSync(this.dir).filter((f) => f.endsWith(".meta.json")).map((f) => f.slice(0, -10)).filter((id) => ID_RE.test(id)).sort().reverse();
    return ids.flatMap((id) => {
      try { return [JSON.parse(readFileSync(join(this.dir, `${id}.meta.json`), "utf8")) as VisibilityHistoryEntry]; }
      catch { return []; /* a broken entry is skipped, never fatal */ }
    }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  read(id: string): Saved | null {
    if (!ID_RE.test(id)) return null;
    try { return JSON.parse(readFileSync(join(this.dir, `${id}.json`), "utf8")) as Saved; } catch { return null; }
  }

  remove(id: string): boolean {
    if (!ID_RE.test(id)) return false;
    const files = [`${id}.json`, `${id}.meta.json`].map((f) => join(this.dir, f)).filter((f) => existsSync(f));
    for (const f of files) rmSync(f, { force: true });
    this.dropStore(id);
    return files.length > 0;
  }

  dropStore(id: string): void { rmSync(this.storeDir(id), { recursive: true, force: true }); }

  resumable(saved: Saved): number {
    return saved.config && saved.engines && existsSync(this.storeDir(saved.id)) ? resumableCalls(saved.report) : 0;
  }
}

export function createVisibilityApi(options: VisibilityApiOptions): VisibilityApi {
  const store = new Measurements(options.dir);
  const run = options.run ?? runVisibility;
  const ready = options.ready ?? engineReady;
  const log = options.log ?? (() => {});
  const live = new Map<string, Run>();
  const plans = new Map<string, Planned>();

  const running = () => [...live.values()].find((r) => r.status === "running");

  async function execute(current: Run, settings: Settings, maxCalls: number, cliVersions: CliVersions): Promise<void> {
    const { config, engines, runs } = settings;
    const t0 = Date.now();
    let error: ApiError | undefined;
    try {
      const report = await run({
        config, runs,
        engines: engines.map((id) => ({ id, apiKey: engineKey(id) ?? "", model: modelFor(config, id), ...(cliVersions.has(id) ? { cliVersion: cliVersions.get(id) } : {}) })),
        dir: store.storeDir(current.id),
        version: options.version,
        // Never more requests than the confirmation showed.
        maxCalls,
        signal: current.stop.signal,
        onProgress: (done, total, record) => {
          const ev: VisibilityProgress = {
            done, total, engine: record.engine, prompt: record.prompt, run: record.run,
            outcome: !record.ok ? "not-measured" : record.analysis?.mentioned ? "named" : "not-named",
            cited: Boolean(record.analysis?.cited),
            ...(record.error ? { error: record.error } : {}),
            t: Date.now() - t0,
          };
          current.events.push(ev);
          emitEvent(current, "progress", ev);
        },
      });
      const saved: Saved = { id: current.id, source: "run", config, engines, runs, report };
      store.save(saved);
      // The report holds every answer: the store is only needed to ask for the missing ones.
      if (!resumableCalls(report)) store.dropStore(current.id);
      log(`done ${current.id} visibility of ${config.brand}: ${report.counts?.completed ?? 0} answers`);
    } catch (e) {
      const nothing = e instanceof NothingMeasuredError;
      // Unless a previous part of this run is already saved, there is no answer to come back to.
      if (nothing && !store.read(current.id)) store.dropStore(current.id);
      error = { code: nothing ? "nothing-measured" : "internal", error: (e as Error).message };
      log(`error ${current.id} visibility of ${config.brand}: ${error.error}`);
    }
    current.status = error ? "error" : "done";
    current.error = error;
    emitEvent(current, error ? "error" : "done", error ?? { id: current.id });
    for (const res of current.listeners) res.end();
    current.listeners.clear();
  }

  function start(id: string, settings: Settings, maxCalls: number, cliVersions: CliVersions = new Map()): void {
    // Finished runs are read back from disk. A failed one stays until the next start, so its error can still be read.
    for (const [key, r] of live) if (r.status !== "running") live.delete(key);
    const current: Run = {
      id, status: "running", events: [], listeners: new Set(), stop: new AbortController(), settled: Promise.resolve(),
      brand: settings.config.brand, total: plannedCalls(settings.config, settings.engines.length, settings.runs),
    };
    live.set(id, current);
    log(`start ${id} visibility of ${settings.config.brand}: ${settings.engines.join(", ")}`);
    current.settled = execute(current, settings, maxCalls, cliVersions);
  }

  function view(saved: Saved): VisibilityRun {
    const { id, source, report, config } = saved;
    const samePanel = report.panelHash
      ? store.list().filter((e) => e.domain === report.domain && e.panelHash === report.panelHash).reverse()
      : [];
    const previousId = samePanel.filter((e) => Date.parse(e.createdAt) < Date.parse(report.createdAt) && e.id !== id).at(-1)?.id;
    const previous = previousId ? store.read(previousId) : null;
    let compared: Pick<VisibilityRun, "baseline" | "comparison"> = report.comparison ? { comparison: report.comparison } : {};
    if (previous) {
      try { compared = compareWithPrevious({ id: previous.id, report: previous.report }, report); } catch { /* not comparable: show the report alone */ }
    }
    const resumable = store.resumable(saved);
    return {
      id, source, report, channels: channelViews(report), ...(config ? { config } : {}),
      resumable, resumableMaxRequests: resumable ? resumableRequests(report) : 0, ...compared, trend: samePanel,
    };
  }

  const confirmed = (res: ServerResponse, calls: number, confirmCalls: unknown): boolean => {
    if (confirmCalls === calls) return true;
    sendError(res, 400, "bad-request", `This makes ${calls} calls. Confirm the number before starting.`);
    return false;
  };

  const busy = (res: ServerResponse): boolean => {
    if (!running()) return false;
    sendError(res, 429, "bad-request", "A visibility measurement is already running. Wait for it or stop it first.");
    return true;
  };

  /** The JSON body, or undefined after answering 400 or 415. */
  async function json(req: IncomingMessage, res: ServerResponse, max: number): Promise<{ value: unknown } | undefined> {
    if (!requireJson(req, res)) return undefined;
    try {
      return { value: JSON.parse(await readBody(req, max)) };
    } catch (e) {
      sendError(res, 400, "bad-request", e instanceof SyntaxError ? "The request is not valid JSON." : (e as Error).message);
      return undefined;
    }
  }

  async function handlePlan(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await json(req, res, MAX_CONFIG);
    if (!body) return;
    try {
      const settings = parseVisibilityRequest(body.value, ready);
      const plan = planFor(settings);
      plans.set(plan.id, { settings, plan });
      for (const id of [...plans.keys()].slice(0, Math.max(0, plans.size - MAX_PLANS))) plans.delete(id);
      sendJson(res, 200, plan);
    } catch (e) {
      sendError(res, 400, "bad-request", (e as Error).message);
    }
  }

  async function handleStart(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await json(req, res, MAX_CONFIG);
    if (!body) return;
    const { plan: planId, confirmCalls } = (body.value ?? {}) as Partial<StartVisibilityRequest>;
    const planned = plans.get(String(planId));
    if (!planned) { sendError(res, 400, "bad-request", "Check the calls again before starting: this plan is no longer available."); return; }
    if (!confirmed(res, planned.plan.calls, confirmCalls)) return;
    // The same confirmation sent twice (a double click, a retried request) is one measurement.
    if (!planned.runId) {
      if (busy(res)) return;
      planned.runId = newRunId();
      start(planned.runId, planned.settings, planned.plan.maxRequests);
    }
    sendJson(res, 202, { id: planned.runId });
  }

  async function handleImport(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await json(req, res, MAX_IMPORT);
    if (!body) return;
    try {
      const report = readVisibilityReport(body.value);
      const known = store.list().find((e) => e.createdAt === report.createdAt && e.domain === report.domain && e.panelHash === report.panelHash);
      if (known) { sendJson(res, 200, { id: known.id }); return; }
      // Filed under the day it was measured, so the history stays in order.
      const id = newRunId(new Date(report.createdAt));
      if (!ID_RE.test(id)) throw new Error("The visibility report has an invalid date.");
      store.save({ id, source: "import", report });
      sendJson(res, 201, { id });
    } catch (e) {
      sendError(res, 400, "bad-request", (e as Error).message);
    }
  }

  async function handleResume(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
    const body = await json(req, res, MAX_CONFIG);
    if (!body) return;
    const saved = store.read(id);
    if (!saved) { sendError(res, 404, "not-found", "No measurement with this id."); return; }
    const calls = store.resumable(saved);
    if (!calls) { sendError(res, 400, "bad-request", "This measurement has no missing answers to ask for."); return; }
    const engines = saved.engines!;
    // An engine that already gave all its answers is not asked again, so it does not have to be available.
    const open = missingByEngine(saved.report);
    const unready = engines.filter((e) => open.has(e) && !ready(e));
    if (unready.length) { sendError(res, 400, "bad-request", unready.map((e) => `${e}: ${engineMissing(e)}.`).join(" ")); return; }
    const cliVersions: CliVersions = new Map(saved.report.engines.filter((e) => !open.has(e.id)).map((e) => [e.id, e.cliVersion]));
    if (!confirmed(res, calls, (body.value as { confirmCalls?: unknown } | null)?.confirmCalls) || busy(res)) return;
    start(id, { config: saved.config!, engines, runs: saved.runs ?? saved.report.runs }, resumableRequests(saved.report), cliVersions);
    sendJson(res, 202, { id });
  }

  function handleOne(res: ServerResponse, id: string): void {
    const current = live.get(id);
    if (current?.status === "running") { sendJson(res, 202, { status: "running" }); return; }
    const saved = store.read(id);
    if (saved) { sendJson(res, 200, view(saved)); return; }
    if (current?.error) { sendJson(res, current.error.code === "nothing-measured" ? 502 : 500, current.error); return; }
    sendError(res, 404, "not-found", "No measurement with this id.");
  }

  function handleDelete(res: ServerResponse, id: string): void {
    if (live.get(id)?.status === "running") { sendError(res, 400, "bad-request", "Stop this measurement before deleting it."); return; }
    if (!store.remove(id)) { sendError(res, 404, "not-found", "No measurement with this id."); return; }
    live.delete(id);
    res.writeHead(204).end();
  }

  return {
    async handle(req, res, path) {
      const method = req.method ?? "GET";
      if (path === "/api/visibility") {
        if (method === "GET") { sendJson(res, 200, store.list()); return true; }
        if (method === "POST") { await handleStart(req, res); return true; }
        return false;
      }
      if (path === "/api/visibility/engines" && method === "GET") {
        sendJson(res, 200, ENGINE_IDS.map((id): VisibilityEngineInfo => {
          const spec = ENGINES[id];
          return { id, kind: spec.kind, label: spec.label, model: spec.defaultModel, ready: ready(id), needs: spec.kind === "cli" ? [spec.command!] : spec.envKeys };
        }));
        return true;
      }
      if (path === "/api/visibility/plan" && method === "POST") { await handlePlan(req, res); return true; }
      if (path === "/api/visibility/running" && method === "GET") {
        const r = running();
        sendJson(res, 200, r ? { id: r.id, brand: r.brand, done: r.events.at(-1)?.done ?? 0, total: r.total } satisfies VisibilityRunning : null);
        return true;
      }
      if (path === "/api/visibility/import" && method === "POST") { await handleImport(req, res); return true; }

      const match = path.match(/^\/api\/visibility\/([^/]+)(?:\/(events|stop|resume))?$/);
      if (!match) return false;
      const [, id, action] = match;
      if (!action && method === "GET") handleOne(res, id);
      else if (!action && method === "DELETE") handleDelete(res, id);
      else if (action === "events" && method === "GET") {
        const current = live.get(id);
        if (!current && !store.read(id)) sendError(res, 404, "not-found", "No measurement with this id.");
        else streamRun(res, id, current);
      } else if (action === "stop" && method === "POST") {
        const current = live.get(id);
        if (current?.status !== "running") sendError(res, 404, "not-found", "No running measurement with this id.");
        else { current.stop.abort(); sendJson(res, 202, { status: "stopping" }); }
      } else if (action === "resume" && method === "POST") await handleResume(req, res, id);
      else return false;
      return true;
    },

    async close() {
      const active = [...live.values()].filter((r) => r.status === "running");
      if (active.length) log("stopping: waiting for the AI calls already sent, so their answers are saved");
      for (const r of active) {
        r.stop.abort();
        for (const l of r.listeners) l.end();
      }
      await Promise.all(active.map((r) => r.settled));
    },
  };
}
