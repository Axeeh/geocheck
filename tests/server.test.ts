import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UnreachableError } from "../src/audit.js";
import { newRunId, parseStartRequest, phaseOf, startDashboardServer, type DashboardServer } from "../src/server.js";
import { resolveStaticFile } from "../src/static-server.js";
import { normalizeUrl, resolveTarget } from "../src/target.js";
import type { DashboardReport } from "../src/dashboard/contract.js";
import type { AuditOptions, AuditResult } from "../src/types.js";

/** A stand-in for the engine's report builder: the server only needs the shape. */
function stubReport(audit: AuditResult, meta: { id: string; target: string; targetKind: "url" | "folder"; createdAt: string; durationMs: number }): DashboardReport {
  const score = (kind: "seo" | "geo", value: number) => ({ kind, value, band: "good" as const, pillars: [], summary: { en: "", it: "" } });
  return { version: 1, ...meta, scores: { seo: score("seo", 80), geo: score("geo", 60) }, findings: [], checks: [], pages: [], audit, notes: [] };
}

const fakeAudit = async (o: AuditOptions): Promise<AuditResult> => {
  o.onProgress?.("home page");
  o.onProgress?.("robots.txt");
  o.onProgress?.("page 1: " + o.url);
  if (o.url.includes("down.example")) throw new UnreachableError(o.url, "ENOTFOUND");
  return { site: { start: o.url } as AuditResult["site"], pages: [], issues: [], score: { overall: 70, categories: { crawl: 70, onpage: 70, ai: 70, local: 70 } } };
};

let dir: string;
let dash: DashboardServer;
let lastAuditUrl = "";

async function start(runAudit = fakeAudit) {
  dash = await startDashboardServer({
    port: 0,
    historyDir: join(dir, "history"),
    webDir: join(dir, "web"),
    runAudit: async (o) => { lastAuditUrl = o.url; return runAudit(o); },
    toReport: stubReport,
  });
}

const origin = () => dash.url.replace(/\/$/, "");
const post = (target: unknown, headers: Record<string, string> = { origin: origin() }) =>
  fetch(`${dash.url}api/audits`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(target) });

/** Reads the SSE stream to the end and returns the event names in order. */
async function events(id: string): Promise<{ event: string; data: unknown }[]> {
  const res = await fetch(`${dash.url}api/audits/${id}/events`);
  const text = await res.text();
  return text.split("\n\n").filter((b) => b.startsWith("event:")).map((b) => {
    const [e, d] = b.split("\n");
    return { event: e.slice(7), data: JSON.parse(d.slice(6)) };
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "geocheck-serve-"));
  mkdirSync(join(dir, "web"));
  writeFileSync(join(dir, "web", "index.html"), "<!doctype html><title>dash</title>");
  writeFileSync(join(dir, "web", "app.js"), "console.log(1)");
});

afterEach(async () => {
  await dash?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("dashboard server", () => {
  it("serves the UI with a strict CSP and refuses path traversal", async () => {
    await start();
    const home = await fetch(dash.url);
    expect(home.status).toBe(200);
    expect(home.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(await home.text()).toContain("dash");
    expect((await fetch(`${dash.url}app.js`)).headers.get("content-type")).toMatch(/javascript/);
    expect((await fetch(`${dash.url}..%2f..%2fpackage.json`)).status).toBe(404);
  });

  it("answers only to loopback host names (DNS rebinding)", async () => {
    await start();
    const status = await new Promise<number>((ok, fail) => {
      const req = request({ host: "127.0.0.1", port: dash.port, path: "/api/history", headers: { host: "evil.example:80" } }, (res) => { res.resume(); ok(res.statusCode!); });
      req.on("error", fail);
      req.end();
    });
    expect(status).toBe(403);
  });

  it("refuses state-changing requests from other origins", async () => {
    await start();
    expect((await post({ target: "example.com" }, {})).status).toBe(403);
    expect((await post({ target: "example.com" }, { origin: "https://evil.example" })).status).toBe(403);
    const wrongType = await fetch(`${dash.url}api/audits`, { method: "POST", headers: { origin: origin(), "content-type": "text/plain" }, body: "{}" });
    expect(wrongType.status).toBe(415);
  });

  it("runs an audit, streams progress, stores and deletes the report", async () => {
    await start();
    const res = await post({ target: "example.com", maxPages: 5 });
    expect(res.status).toBe(202);
    const { id } = await res.json() as { id: string };
    const evs = await events(id);
    expect(evs.map((e) => e.event)).toEqual(["progress", "progress", "progress", "progress", "progress", "done"]);
    expect((evs[1].data as { phase: string }).phase).toBe("home");
    expect(lastAuditUrl).toBe("https://example.com/");

    const report = await (await fetch(`${dash.url}api/audits/${id}`)).json() as DashboardReport;
    expect(report.id).toBe(id);
    expect(report.targetKind).toBe("url");
    const history = await (await fetch(`${dash.url}api/history`)).json() as { id: string; seo: number; geo: number }[];
    expect(history).toEqual([expect.objectContaining({ id, seo: 80, geo: 60 })]);

    // A late listener on a finished run gets the done event straight away.
    expect((await events(id)).at(-1)?.event).toBe("done");

    expect((await fetch(`${dash.url}api/history/${id}`, { method: "DELETE", headers: { origin: origin() } })).status).toBe(204);
    expect((await fetch(`${dash.url}api/audits/${id}`)).status).toBe(404);
  });

  it("reports an unreachable site as such, never as a score", async () => {
    await start();
    const { id } = await (await post({ target: "https://down.example" })).json() as { id: string };
    const evs = await events(id);
    expect(evs.at(-1)).toEqual({ event: "error", data: expect.objectContaining({ code: "unreachable" }) });
    expect((await fetch(`${dash.url}api/audits/${id}`)).status).toBe(502);
    expect(await (await fetch(`${dash.url}api/history`)).json()).toEqual([]);
  });

  it("rejects bad targets and options before starting", async () => {
    await start();
    expect((await post({ target: "" })).status).toBe(400);
    expect((await post({ target: "not a site" })).status).toBe(400);
    expect((await post({ target: join(dir, "missing-folder") })).status).toBe(400);
    expect((await post({ target: "example.com", maxPages: 0 })).status).toBe(400);
    expect((await post({ target: "example.com", phonePrefix: "39" })).status).toBe(400);
  });

  it("audits a local folder through a temporary loopback server", async () => {
    const site = join(dir, "site");
    mkdirSync(join(site, "about"), { recursive: true });
    writeFileSync(join(site, "index.html"), `<!doctype html><html lang="en"><head><title>Example Bakery home</title></head><body><h1>Bread</h1><a href="/about/">About</a></body></html>`);
    writeFileSync(join(site, "about", "index.html"), `<!doctype html><html lang="en"><head><title>About Example Bakery</title></head><body><h1>About us</h1></body></html>`);
    const { runAudit } = await import("../src/audit.js");
    await start(runAudit);
    const { id } = await (await post({ target: site })).json() as { id: string };
    expect((await events(id)).at(-1)?.event).toBe("done");
    const report = await (await fetch(`${dash.url}api/audits/${id}`)).json() as DashboardReport;
    expect(report.targetKind).toBe("folder");
    expect(report.audit.site.isLocal).toBe(true);
    expect(report.audit.pages.map((p) => new URL(p.url).pathname)).toEqual(["/", "/about/"]);
    expect(lastAuditUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  });
});

describe("dashboard helpers", () => {
  it("validates start requests", () => {
    expect(parseStartRequest({ target: " example.com ", maxPages: "10", pageSpeed: true })).toEqual({ target: "example.com", maxPages: 10, pageSpeed: true });
    expect(() => parseStartRequest({ target: 5 })).toThrow();
    expect(() => parseStartRequest({ target: "x.com", maxPages: 501 })).toThrow();
  });

  it("makes time-sortable run ids and maps progress phases", () => {
    expect(newRunId(new Date(2026, 11, 4, 10, 15, 0))).toMatch(/^20261204-101500-[0-9a-f]{4}$/);
    expect(phaseOf("sitemap URLs 1-8 of 20")).toBe("sitemap");
    expect(phaseOf("page 3: https://example.com/a")).toBe("pages");
    expect(phaseOf("canonical target: https://example.com/")).toBe("canonical");
  });

  it("resolves targets: URLs, localhost and existing folders", () => {
    expect(resolveTarget("example.com")).toEqual({ kind: "url", url: "https://example.com/" });
    expect(resolveTarget("localhost:3000")).toEqual({ kind: "url", url: "http://localhost:3000/" });
    expect(resolveTarget(dir)).toEqual({ kind: "folder", dir });
    expect(() => resolveTarget(join(dir, "nope"))).toThrow(/does not exist/);
    expect(() => normalizeUrl("hello")).toThrow();
    expect(() => normalizeUrl("ftp://example.com")).toThrow();
  });

  it("maps URL paths to files without leaving the root", () => {
    const root = join(dir, "web");
    mkdirSync(join(root, "blog"));
    writeFileSync(join(root, "blog", "index.html"), "x");
    writeFileSync(join(root, "contact.html"), "x");
    expect(resolveStaticFile(root, "/")).toBe(join(root, "index.html"));
    expect(resolveStaticFile(root, "/blog/")).toBe(join(root, "blog", "index.html"));
    expect(resolveStaticFile(root, "/contact")).toBe(join(root, "contact.html"));
    expect(resolveStaticFile(root, "/../../etc/passwd")).toBeNull();
    expect(resolveStaticFile(root, "/%2e%2e/%2e%2e/secret")).toBeNull();
    expect(resolveStaticFile(root, "/missing")).toBeNull();
  });
});
