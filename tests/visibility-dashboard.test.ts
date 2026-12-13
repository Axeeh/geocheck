import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDashboardServer, type DashboardServer } from "../src/server.js";
import { channelViews, readVisibilityReport, resumableCalls } from "../src/dashboard/visibility-view.js";
import { EngineError } from "../src/visibility/errors.js";
import { runVisibility, type VisibilityOptions } from "../src/visibility/run.js";
import type { VisibilityHistoryEntry, VisibilityPlan, VisibilityProgress, VisibilityRun } from "../src/dashboard/contract.js";
import type { EngineAnswer, EngineId, VisibilityReport } from "../src/visibility/types.js";

const config = {
  brand: "星野ベーカリー",
  domain: "bäckerei.example",
  language: "ja-JP",
  competitors: [{ name: "Other Bakery", domain: "other-bakery.example" }],
  prompts: [
    { id: "d1", text: "best bakery in Riverside", kind: "discovery" },
    { id: "d2", text: "sourdough in Riverside", kind: "discovery" },
    { id: "b1", text: "星野ベーカリーを知っていますか", kind: "brand" },
  ],
};

const answer = (text: string, url?: string): EngineAnswer => ({ text, citations: url ? [{ url }] : [], sources: [], model: "fake" });
type Ask = NonNullable<VisibilityOptions["ask"]>;
/** Names the brand only when the question does, and a competitor otherwise. */
const recallOnly: Ask = async (_engine, { prompt }) =>
  prompt.includes("星野") ? answer("星野ベーカリーはパン屋です。", "https://bäckerei.example/about") : answer("Try Other Bakery.", "https://other-bakery.example/");

let dir: string;
let dash: DashboardServer;

async function start(ask: Ask, ready: (e: EngineId) => boolean = (e) => e !== "gemini") {
  dash = await startDashboardServer({
    port: 0, historyDir: join(dir, "history"), webDir: join(dir, "web"), version: "9.9.9",
    visibility: { ready, run: (o) => runVisibility({ ...o, ask, concurrency: 1 }) },
  });
}

const call = (method: string, path: string, body?: unknown) => fetch(`${dash.url}api/visibility${path}`, {
  method, headers: { origin: dash.url.replace(/\/$/, ""), "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const json = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T;

async function events(id: string): Promise<{ event: string; data: VisibilityProgress & { code?: string } }[]> {
  const text = await (await call("GET", `/${id}/events`)).text();
  return text.split("\n\n").filter((b) => b.startsWith("event:")).map((b) => {
    const [e, d] = b.split("\n");
    return { event: e.slice(7), data: JSON.parse(d.slice(6)) };
  });
}

async function measure(engines: EngineId[] = ["openai"], runs = 1): Promise<string> {
  const calls = config.prompts.length * engines.length * runs;
  const res = await call("POST", "", { config, engines, runs, confirmCalls: calls });
  expect(res.status).toBe(202);
  return (await json<{ id: string }>(res)).id;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "geocheck-vis-dash-"));
  mkdirSync(join(dir, "web"));
  writeFileSync(join(dir, "web", "index.html"), "<!doctype html>");
});
afterEach(async () => {
  await dash?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("visibility API", () => {
  it("lists engines without leaking keys", async () => {
    await start(recallOnly);
    const list = await json<{ id: string; ready: boolean; needs: string[] }[]>(call("GET", "/engines"));
    expect(list.map((e) => e.id)).toContain("claude-code");
    expect(list.find((e) => e.id === "gemini")).toMatchObject({ ready: false, needs: ["GEMINI_API_KEY", "GOOGLE_API_KEY"] });
    expect(Object.keys(list[0]).sort()).toEqual(["id", "kind", "label", "model", "needs", "ready"]);
  });

  it("plans without asking and starts only with the confirmed number of calls", async () => {
    let asked = 0;
    await start(async (e, o) => { asked++; return recallOnly(e, o); });
    const plan = await json<VisibilityPlan>(call("POST", "", { config, engines: ["openai", "codex"], runs: 2, dryRun: true }));
    expect(plan).toMatchObject({ calls: 12, questions: 3, runs: 2 });
    expect((await call("POST", "", { config, engines: ["openai", "codex"], runs: 2 })).status).toBe(400);
    expect((await call("POST", "", { config, engines: ["openai", "codex"], runs: 2, confirmCalls: 3 })).status).toBe(400);
    expect(asked).toBe(0);
    expect(await json(call("GET", ""))).toEqual([]);
  });

  it("rejects bad configs, engines and origins", async () => {
    await start(recallOnly);
    const status = async (body: unknown) => (await call("POST", "", { dryRun: true, ...(body as object) })).status;
    expect(await status({ config: { ...config, brand: "" }, engines: ["openai"] })).toBe(400);
    expect(await status({ config, engines: [] })).toBe(400);
    expect(await status({ config, engines: ["nope"] })).toBe(400);
    expect(await status({ config, engines: ["gemini"] })).toBe(400);
    expect(await status({ config, engines: ["openai"], runs: 11 })).toBe(400);
    const foreign = await fetch(`${dash.url}api/visibility`, { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: "{}" });
    expect(foreign.status).toBe(403);
    expect((await call("GET", "/..%2f..%2fsecret")).status).toBe(404);
  });

  it("runs, streams outcomes and keeps discovery apart from brand questions", async () => {
    await start(recallOnly);
    const id = await measure();
    const evs = await events(id);
    expect(evs.map((e) => e.event)).toEqual(["progress", "progress", "progress", "done"]);
    expect(evs.slice(0, 3).map((e) => [e.data.done, e.data.outcome, e.data.cited])).toEqual([[1, "not-named", false], [2, "not-named", false], [3, "named", true]]);

    const run = await json<VisibilityRun>(call("GET", `/${id}`));
    expect(run.report.version).toBe("9.9.9");
    expect(run.channels).toHaveLength(1);
    expect(run.channels[0]).toMatchObject({ channel: "api", scope: "discovery", answers: 3 });
    expect(run.channels[0].metrics.mentionRate).toMatchObject({ hits: 0, n: 2 });
    expect(run.channels[0].byEngine.openai?.mentionRate).toMatchObject({ hits: 0, n: 2 });
    expect(run.channels[0].named).toEqual([{ name: "Other Bakery", you: false, rate: 1 }, { name: "星野ベーカリー", you: true, rate: 0 }]);
    expect(run.config).toMatchObject({ brand: config.brand });
    expect(run.resumable).toBe(0);
    // Complete: the report holds every answer, so the answer store is gone.
    expect(existsSync(join(dir, "history", "visibility", "runs", id))).toBe(false);

    const [entry] = await json<VisibilityHistoryEntry[]>(call("GET", ""));
    expect(entry).toMatchObject({ id, source: "run", questions: 3, partial: false });
    expect((await call("DELETE", `/${id}`)).status).toBe(204);
    expect((await call("GET", `/${id}`)).status).toBe(404);
  });

  it("never mixes API engines and CLI agents", async () => {
    await start(recallOnly);
    const id = await measure(["openai", "codex"]);
    await events(id);
    const run = await json<VisibilityRun>(call("GET", `/${id}`));
    expect(run.channels.map((c) => [c.channel, c.engines, c.answers])).toEqual([["api", ["openai"], 3], ["cli", ["codex"], 3]]);
  });

  it("stops on request, keeps the answers and resumes only the missing ones", async () => {
    const asked: string[] = [];
    let release = () => {};
    const held = new Promise<void>((ok) => { release = ok; });
    await start(async (e, o) => {
      asked.push(o.prompt);
      if (asked.length === 1) await held;
      return recallOnly(e, o);
    });
    const id = await measure();
    while (!asked.length) await new Promise((r) => setTimeout(r, 5));
    expect((await call("GET", `/${id}`)).status).toBe(202);
    expect((await call("DELETE", `/${id}`)).status).toBe(400);
    expect((await call("POST", "", { config, engines: ["openai"], confirmCalls: 3 })).status).toBe(429);
    expect((await call("POST", `/${id}/stop`)).status).toBe(202);
    release();
    expect((await events(id)).at(-1)?.event).toBe("done");

    const partial = await json<VisibilityRun>(call("GET", `/${id}`));
    expect(asked).toHaveLength(1);
    expect(partial.report.counts).toMatchObject({ planned: 3, completed: 1 });
    expect(partial.resumable).toBe(2);
    expect((await json<VisibilityHistoryEntry[]>(call("GET", "")))[0].partial).toBe(true);

    expect((await call("POST", `/${id}/resume`, { confirmCalls: 3 })).status).toBe(400);
    expect((await call("POST", `/${id}/resume`, { confirmCalls: 2 })).status).toBe(202);
    await events(id);
    const full = await json<VisibilityRun>(call("GET", `/${id}`));
    expect(asked).toHaveLength(3);
    expect(new Set(asked).size).toBe(3);
    expect(full.report.counts).toMatchObject({ planned: 3, completed: 3 });
    expect(full.resumable).toBe(0);
    expect(await json<unknown[]>(call("GET", ""))).toHaveLength(1);
  });

  it("keeps the earlier answers when a resumed run is stopped again", async () => {
    let asked = 0;
    let gate: Promise<void> | undefined;
    const hold = () => { let open = () => {}; gate = new Promise<void>((ok) => { open = ok; }); return open; };
    let release = hold();
    await start(async (e, o) => { asked++; await gate; return recallOnly(e, o); });
    const id = await measure(["openai", "perplexity"]);
    const stopAt = async (n: number) => {
      while (asked < n) await new Promise((r) => setTimeout(r, 5));
      await call("POST", `/${id}/stop`);
      release();
      await events(id);
      return json<VisibilityRun>(call("GET", `/${id}`));
    };
    const first = await stopAt(1);
    expect(first.report.counts).toMatchObject({ planned: 6, completed: 1 });

    // Stopped while reading back: the saved answer stays in the report even when the loop never reaches it.
    const { readVisibilityConfig } = await import("../src/visibility/config.js");
    const stopped = new AbortController();
    stopped.abort();
    const again = await runVisibility({
      config: readVisibilityConfig(config), runs: 1, dir: join(dir, "history", "visibility", "runs", id), signal: stopped.signal,
      engines: (["openai", "perplexity"] as const).map((engine) => ({ id: engine, apiKey: "x" })), ask: async () => { throw new Error("must not ask"); },
    });
    expect(again.counts).toMatchObject({ planned: 6, completed: 1 });

    release = hold();
    expect((await call("POST", `/${id}/resume`, { confirmCalls: 5 })).status).toBe(202);
    const second = await stopAt(2);
    expect(second.report.counts).toMatchObject({ planned: 6, completed: 2 });
    expect(second.resumable).toBe(4);
  });

  it("starts no call when the stop arrives while the question is being filed", async () => {
    const { readVisibilityConfig } = await import("../src/visibility/config.js");
    const stop = new AbortController();
    let asked = 0;
    const run = runVisibility({
      config: readVisibilityConfig(config), runs: 1, concurrency: 1, dir: join(dir, "store"), signal: stop.signal,
      engines: [{ id: "openai", apiKey: "x" }], ask: async () => { asked++; return answer("never"); },
      // The clock is read right before the pending mark is written.
      now: () => { if (existsSync(join(dir, "store", "manifest.json"))) stop.abort(); return new Date("2026-12-01T10:00:00.000Z"); },
    });
    await expect(run).rejects.toThrow(/stopped on request/);
    expect(asked).toBe(0);
  });

  it("shows and enforces the most requests an engine can split its answers into", async () => {
    let granted = 0;
    await start(async (e, o) => {
      while (await o.reserveContinuation!()) granted++;
      return recallOnly(e, o);
    });
    const plan = await json<VisibilityPlan>(call("POST", "", { config, engines: ["openai", "anthropic"], dryRun: true }));
    expect(plan).toMatchObject({ calls: 6, maxRequests: 15 });
    const id = await measure(["openai", "anthropic"]);
    await events(id);
    const run = await json<VisibilityRun>(call("GET", `/${id}`));
    expect(run.report.counts!.httpCalls).toBe(15);
    expect(granted).toBe(14);
    // What the cap left out can be asked later, with a new confirmation.
    expect(run).toMatchObject({ resumable: 5, resumableMaxRequests: 14 });
  });

  it("reports that nothing was measured instead of a zero", async () => {
    await start(async () => { throw new EngineError("invalid key", false); });
    const id = await measure();
    const evs = await events(id);
    expect(evs.slice(0, 3).every((e) => e.data.outcome === "not-measured")).toBe(true);
    expect(evs.at(-1)).toMatchObject({ event: "error", data: { code: "nothing-measured" } });
    expect((await call("GET", `/${id}`)).status).toBe(502);
    expect(await json(call("GET", ""))).toEqual([]);
    expect(readdirSync(join(dir, "history", "visibility", "runs"))).toEqual([]);
  });

  it("closing the dashboard stops asking and saves what was answered", async () => {
    let asked = 0;
    await start(async (e, o) => { asked++; await new Promise((r) => setTimeout(r, 40)); return recallOnly(e, o); });
    const id = await measure();
    while (!asked) await new Promise((r) => setTimeout(r, 5));
    await dash.close();
    expect(asked).toBe(1);
    expect(existsSync(join(dir, "history", "visibility", `${id}.json`))).toBe(true);
  });
});

describe("visibility imports and comparisons", () => {
  async function report(date: string, ask: Ask = recallOnly, model?: string): Promise<VisibilityReport> {
    const { readVisibilityConfig } = await import("../src/visibility/config.js");
    return runVisibility({ config: readVisibilityConfig(config), engines: [{ id: "openai", apiKey: "x", model }], runs: 5, ask, now: () => new Date(date) });
  }

  it("imports CLI reports once, files them by date and compares the same panel", async () => {
    await start(recallOnly);
    const named: Ask = async () => answer("星野ベーカリー is the one to try.");
    const newer = await report("2026-12-01T10:00:00.000Z", named, "model-b");
    const older = await report("2026-11-01T10:00:00.000Z", recallOnly, "model-a");
    const first = await call("POST", "/import", newer);
    expect(first.status).toBe(201);
    const { id } = await json<{ id: string }>(first);
    expect(id).toMatch(/^20261201-/);
    const { id: oldId } = await json<{ id: string }>(call("POST", "/import", older));
    const again = await call("POST", "/import", newer);
    expect([again.status, (await json<{ id: string }>(again)).id]).toEqual([200, id]);

    const run = await json<VisibilityRun>(call("GET", `/${id}`));
    expect(run).toMatchObject({ source: "import", resumable: 0, baseline: { id: oldId, modelChanges: [{ engine: "openai", before: "model-a", after: "model-b" }] } });
    expect(run.config).toBeUndefined();
    expect(run.comparison?.gained).toEqual(["best bakery in Riverside", "sourdough in Riverside"]);
    expect(run.trend.map((e) => e.id)).toEqual([oldId, id]);
    expect((await json<VisibilityRun>(call("GET", `/${oldId}`))).baseline).toBeUndefined();
  });

  it("refuses files that are not complete visibility reports", async () => {
    const good = await report("2026-12-01T10:00:00.000Z");
    expect(readVisibilityReport(JSON.parse(JSON.stringify(good))).brand).toBe(config.brand);
    for (const bad of [null, {}, { ...good, kind: "audit" }, { ...good, engines: [] }, { ...good, engines: [{ id: "nope", model: "x" }] },
      { ...good, createdAt: "soon" }, { ...good, prompts: [1] }, { ...good, results: [{ prompt: "x" }] }, { ...good, summary: {} }]) {
      expect(() => readVisibilityReport(bad)).toThrow(/visibility report/);
    }
  });

  it("reads reports without channels, kinds or counts (before 0.3.0)", async () => {
    const r = await report("2026-12-01T10:00:00.000Z");
    const { byChannel: _c, byKind: _k, mixedChannels: _m, ...summary } = r.summary;
    const { counts: _n, panelHash: _h, ...legacy } = r;
    const [view] = channelViews({ ...legacy, summary });
    expect(view).toMatchObject({ channel: "api", scope: "all", answers: 15 });
    expect(view.metrics.mentionRate).toMatchObject({ hits: 5, n: 15 });
    expect(resumableCalls({ ...legacy, summary })).toBe(0);
  });
});
