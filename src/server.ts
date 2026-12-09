/**
 * `geocheck serve`: the local dashboard. A loopback-only HTTP server that
 * serves the browser UI in `web/`, runs audits on request, streams progress
 * with server-sent events and keeps a history of reports on disk.
 *
 * The API is documented in `src/dashboard/contract.ts`.
 */
import { randomBytes } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runAudit as defaultRunAudit, UnreachableError } from "./audit.js";
import { MIME, resolveStaticFile, serveFolder } from "./static-server.js";
import { resolveTarget } from "./target.js";
import type { toDashboardReport } from "./dashboard/report.js";
import type { ApiError, DashboardReport, HistoryEntry, ProgressEvent, StartAuditRequest } from "./dashboard/contract.js";
import type { AuditOptions, AuditResult } from "./types.js";

export const DEFAULT_PORT = 4747;
const MAX_BODY = 16 * 1024;
const MAX_RUNNING = 2;
const HISTORY_LIMIT = 100;
/** Finished runs kept in memory; older ones are read back from the history folder. */
const MEMORY_LIMIT = 20;

export interface DashboardServerOptions {
  port?: number;
  /** Where reports are stored. Default: ~/.geocheck/history. */
  historyDir?: string;
  /** Folder with the UI. Default: the package's `web/`. */
  webDir?: string;
  /** Injected for tests. */
  runAudit?: (options: AuditOptions) => Promise<AuditResult>;
  toReport?: typeof toDashboardReport;
  /** Extra audit options for every run (tests inject `fetch` here). */
  auditDefaults?: Partial<AuditOptions>;
  log?: (line: string) => void;
}

interface Run {
  id: string;
  target: string;
  status: "running" | "done" | "error";
  events: ProgressEvent[];
  listeners: Set<ServerResponse>;
  report?: DashboardReport;
  error?: ApiError;
}

export interface DashboardServer {
  url: string;
  port: number;
  server: Server;
  close(): Promise<void>;
}

export const defaultHistoryDir = (): string => join(homedir(), ".geocheck", "history");
export const defaultWebDir = (): string => fileURLToPath(new URL("../web/", import.meta.url));

/** Time-sortable, URL-safe run id: 20261204-101500-a1b2. */
export function newRunId(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `${stamp}-${randomBytes(2).toString("hex")}`;
}

const ID_RE = /^\d{8}-\d{6}-[0-9a-f]{4}$/;

export function phaseOf(message: string): ProgressEvent["phase"] {
  if (/^home/i.test(message)) return "home";
  if (/^(redirects|robots)/i.test(message)) return "robots";
  if (/^sitemap/i.test(message)) return "sitemap";
  if (/^page \d+/i.test(message)) return "pages";
  if (/^canonical/i.test(message)) return "canonical";
  if (/pagespeed/i.test(message)) return "pagespeed";
  if (/^scor/i.test(message)) return "scoring";
  return "start";
}

/* ---------------- history on disk ---------------- */

class History {
  constructor(private dir: string) {}

  private ensure(): void {
    mkdirSync(this.dir, { recursive: true });
  }

  save(report: DashboardReport): void {
    this.ensure();
    writeFileSync(join(this.dir, `${report.id}.json`), JSON.stringify(report));
    const entry: HistoryEntry = {
      id: report.id, target: report.target, targetKind: report.targetKind, createdAt: report.createdAt,
      seo: report.scores.seo.value, geo: report.scores.geo.value, findings: report.findings.length,
    };
    writeFileSync(join(this.dir, `${report.id}.meta.json`), JSON.stringify(entry));
    this.prune();
  }

  list(): HistoryEntry[] {
    if (!existsSync(this.dir)) return [];
    const ids = readdirSync(this.dir).filter((f) => f.endsWith(".meta.json")).map((f) => f.slice(0, -10))
      .filter((id) => ID_RE.test(id)).sort().reverse().slice(0, HISTORY_LIMIT);
    const out: HistoryEntry[] = [];
    for (const id of ids) {
      try { out.push(JSON.parse(readFileSync(join(this.dir, `${id}.meta.json`), "utf8")) as HistoryEntry); }
      catch { /* a broken entry is skipped, never fatal */ }
    }
    return out;
  }

  read(id: string): DashboardReport | null {
    if (!ID_RE.test(id)) return null;
    const file = join(this.dir, `${id}.json`);
    if (!existsSync(file)) return null;
    try { return JSON.parse(readFileSync(file, "utf8")) as DashboardReport; } catch { return null; }
  }

  remove(id: string): boolean {
    if (!ID_RE.test(id)) return false;
    const files = [`${id}.json`, `${id}.meta.json`].map((f) => join(this.dir, f)).filter((f) => existsSync(f));
    for (const f of files) rmSync(f, { force: true });
    return files.length > 0;
  }

  private prune(): void {
    const ids = readdirSync(this.dir).filter((f) => f.endsWith(".meta.json")).map((f) => f.slice(0, -10))
      .filter((id) => ID_RE.test(id)).sort().reverse();
    for (const id of ids.slice(HISTORY_LIMIT)) this.remove(id);
  }
}

/* ---------------- HTTP helpers ---------------- */

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(data);
}

function sendError(res: ServerResponse, status: number, code: ApiError["code"], error: string): void {
  sendJson(res, status, { error, code } satisfies ApiError);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) { fail(new Error("Request body too large.")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => ok(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });
}

/** Validates a start request. Throws a user-readable Error. */
export function parseStartRequest(raw: unknown): StartAuditRequest {
  if (!raw || typeof raw !== "object") throw new Error("Send a JSON object with a target.");
  const r = raw as Record<string, unknown>;
  if (typeof r.target !== "string" || !r.target.trim() || r.target.length > 2048) throw new Error("Type a site address or a folder path.");
  const out: StartAuditRequest = { target: r.target.trim() };
  if (r.maxPages !== undefined && r.maxPages !== null && r.maxPages !== "") {
    const n = Number(r.maxPages);
    if (!Number.isInteger(n) || n < 1 || n > 500) throw new Error("Pages to analyse must be a whole number between 1 and 500.");
    out.maxPages = n;
  }
  if (r.phonePrefix !== undefined && r.phonePrefix !== null && r.phonePrefix !== "") {
    if (typeof r.phonePrefix !== "string" || !/^\+\d{1,4}$/.test(r.phonePrefix)) throw new Error("The phone prefix must look like +39.");
    out.phonePrefix = r.phonePrefix;
  }
  if (r.pageSpeed !== undefined) out.pageSpeed = r.pageSpeed === true;
  return out;
}

/* ---------------- the server ---------------- */

export async function startDashboardServer(options: DashboardServerOptions = {}): Promise<DashboardServer> {
  const history = new History(options.historyDir ?? defaultHistoryDir());
  const webDir = options.webDir ?? defaultWebDir();
  const audit = options.runAudit ?? defaultRunAudit;
  const toReport = options.toReport ?? (await import("./dashboard/report.js")).toDashboardReport;
  const log = options.log ?? (() => {});
  const runs = new Map<string, Run>();
  let port = options.port ?? DEFAULT_PORT;

  const allowedHosts = () => new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);

  function emit(run: Run, event: string, data: unknown): void {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of run.listeners) res.write(frame);
  }

  function finish(run: Run): void {
    for (const res of run.listeners) res.end();
    run.listeners.clear();
    // Keep memory bounded: finished runs live on disk.
    const finished = [...runs.values()].filter((r) => r.status !== "running");
    for (const r of finished.slice(0, Math.max(0, finished.length - MEMORY_LIMIT))) runs.delete(r.id);
  }

  async function execute(run: Run, req: StartAuditRequest): Promise<void> {
    const t0 = Date.now();
    const createdAt = new Date().toISOString();
    const progress = (message: string, phase = phaseOf(message)) => {
      const ev: ProgressEvent = { message, phase, t: Date.now() - t0 };
      run.events.push(ev);
      emit(run, "progress", ev);
    };
    let folder: Awaited<ReturnType<typeof serveFolder>> | undefined;
    try {
      const target = resolveTarget(req.target);
      let url: string;
      if (target.kind === "folder") {
        folder = await serveFolder(target.dir);
        url = folder.origin + "/";
        progress(`serving the folder ${target.dir} at ${url}`, "start");
      } else {
        url = target.url;
        progress(`starting ${url}`, "start");
      }
      const result = await audit({
        ...options.auditDefaults,
        url,
        maxPages: req.maxPages,
        phonePrefix: req.phonePrefix,
        pageSpeed: req.pageSpeed,
        pageSpeedKey: process.env.PAGESPEED_API_KEY,
        onProgress: (m) => progress(m),
      });
      progress("scoring", "scoring");
      const report = toReport(result, {
        id: run.id, target: req.target, targetKind: target.kind, createdAt, durationMs: Date.now() - t0,
      });
      history.save(report);
      run.report = report;
      run.status = "done";
      emit(run, "done", { id: run.id });
      log(`done ${run.id} ${req.target}: SEO ${report.scores.seo.value ?? "not measured"}, GEO ${report.scores.geo.value ?? "not measured"}`);
    } catch (e) {
      const err = e as Error;
      run.error = e instanceof UnreachableError
        ? { code: "unreachable", error: err.message }
        : /does not exist|not a folder|does not look like|Only http|Type a site/.test(err.message)
          ? { code: "bad-request", error: err.message }
          : { code: "internal", error: `The analysis stopped: ${err.message}` };
      run.status = "error";
      emit(run, "error", run.error);
      log(`error ${run.id} ${req.target}: ${err.message}`);
    } finally {
      if (folder) await folder.close();
      finish(run);
    }
  }

  async function handleApi(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const method = req.method ?? "GET";

    if (path === "/api/audits" && method === "POST") {
      if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) {
        sendError(res, 415, "bad-request", "Send the request as application/json.");
        return;
      }
      let body: StartAuditRequest;
      try {
        body = parseStartRequest(JSON.parse(await readBody(req)));
        // Fail fast on a bad target, before a run id exists.
        resolveTarget(body.target);
      } catch (e) {
        sendError(res, 400, "bad-request", e instanceof SyntaxError ? "The request is not valid JSON." : (e as Error).message);
        return;
      }
      const running = [...runs.values()].filter((r) => r.status === "running").length;
      if (running >= MAX_RUNNING) {
        sendError(res, 429, "bad-request", "Two analyses are already running. Wait for one to finish.");
        return;
      }
      const run: Run = { id: newRunId(), target: body.target, status: "running", events: [], listeners: new Set() };
      runs.set(run.id, run);
      log(`start ${run.id} ${body.target}`);
      void execute(run, body);
      sendJson(res, 202, { id: run.id });
      return;
    }

    const events = path.match(/^\/api\/audits\/([^/]+)\/events$/);
    if (events && method === "GET") {
      const id = events[1];
      const run = runs.get(id);
      if (!run && !history.read(id)) { sendError(res, 404, "not-found", "No analysis with this id."); return; }
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
      res.write("retry: 3000\n\n");
      if (!run) { res.end(`event: done\ndata: ${JSON.stringify({ id })}\n\n`); return; }
      for (const ev of run.events) res.write(`event: progress\ndata: ${JSON.stringify(ev)}\n\n`);
      if (run.status === "done") { res.end(`event: done\ndata: ${JSON.stringify({ id })}\n\n`); return; }
      if (run.status === "error") { res.end(`event: error\ndata: ${JSON.stringify(run.error)}\n\n`); return; }
      run.listeners.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 15000);
      res.on("close", () => { clearInterval(ping); run.listeners.delete(res); });
      return;
    }

    const one = path.match(/^\/api\/audits\/([^/]+)$/);
    if (one && method === "GET") {
      const run = runs.get(one[1]);
      if (run?.status === "running") { sendJson(res, 202, { status: "running" }); return; }
      if (run?.status === "error") {
        sendJson(res, run.error!.code === "unreachable" ? 502 : run.error!.code === "bad-request" ? 400 : 500, run.error);
        return;
      }
      const report = run?.report ?? history.read(one[1]);
      if (!report) { sendError(res, 404, "not-found", "No analysis with this id."); return; }
      sendJson(res, 200, report);
      return;
    }

    if (path === "/api/history" && method === "GET") {
      sendJson(res, 200, history.list());
      return;
    }

    const del = path.match(/^\/api\/history\/([^/]+)$/);
    if (del && method === "DELETE") {
      if (!history.remove(del[1])) { sendError(res, 404, "not-found", "No analysis with this id."); return; }
      runs.delete(del[1]);
      res.writeHead(204).end();
      return;
    }

    sendError(res, 404, "not-found", "Unknown API route.");
  }

  function handleStatic(req: IncomingMessage, res: ServerResponse, path: string): void {
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { allow: "GET, HEAD" }).end(); return; }
    const file = resolveStaticFile(webDir, path === "/" ? "/index.html" : path);
    if (!file) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found"); return; }
    res.writeHead(200, {
      "content-type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream",
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      // The UI is fully offline: no external scripts, styles, fonts or images.
      "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    if (req.method === "HEAD") res.end();
    else createReadStream(file).pipe(res);
  }

  const server = createServer((req, res) => {
    // DNS rebinding guard: only answer to our own loopback host names.
    if (!allowedHosts().has(String(req.headers.host ?? "").toLowerCase())) {
      sendError(res, 403, "bad-request", "This dashboard only answers on 127.0.0.1 or localhost.");
      return;
    }
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    const path = url.pathname;
    // Cross-site requests could make this server fetch URLs or read folders: refuse them.
    const origin = req.headers.origin;
    if (req.method !== "GET" && req.method !== "HEAD") {
      let originHost = "";
      try { originHost = origin ? new URL(origin).host.toLowerCase() : ""; } catch { /* invalid origin */ }
      if (!origin || !allowedHosts().has(originHost)) {
        sendError(res, 403, "bad-request", "Requests must come from the dashboard itself.");
        return;
      }
    }
    if (path.startsWith("/api/")) {
      handleApi(req, res, path).catch((e) => {
        if (!res.headersSent) sendError(res, 500, "internal", (e as Error).message);
        else res.end();
      });
      return;
    }
    handleStatic(req, res, path);
  });

  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => ok());
  });
  port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/`,
    port,
    server,
    close: () => new Promise<void>((ok) => {
      for (const run of runs.values()) for (const l of run.listeners) l.end();
      server.closeAllConnections?.();
      server.close(() => ok());
    }),
  };
}
