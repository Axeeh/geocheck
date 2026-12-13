// Client of the AI visibility API of `geocheck serve`, with an offline `?mock=1` version.

import { ApiClientError, followEvents, isMockMode, request } from "./api.js";

const BASE = "/api/visibility";
const runPath = (id, action = "") => `${BASE}/${encodeURIComponent(id)}${action}`;

/** Short names of the engines, as people know them. */
export const ENGINE_NAMES = {
  openai: "OpenAI",
  perplexity: "Perplexity",
  gemini: "Gemini",
  anthropic: "Claude",
  codex: "Codex",
  "claude-code": "Claude Code"
};

export const engineName = (id) => ENGINE_NAMES[id] || id;

/* Mock mode: one stored run, replayed as progress when a measurement is "started". */

let mockData = null;

async function mock() {
  if (!mockData) {
    const res = await fetch("./fixtures/visibility-run.json", { cache: "no-store" });
    if (!res.ok) throw new ApiClientError("Could not load mock fixture.", "internal", res.status);
    const { run, engines } = await res.json();
    mockData = { run, engines, history: [...run.trend].reverse(), stopped: false };
  }
  return mockData;
}

const notInMock = () => new ApiClientError("Not available in the mock preview.", "bad-request", 400);

/* Public API */

export async function getEngines() {
  if (isMockMode()) return (await mock()).engines;
  return (await request("GET", `${BASE}/engines`)).data;
}

export async function getMeasurements() {
  if (isMockMode()) return [...(await mock()).history];
  const { data } = await request("GET", BASE);
  return Array.isArray(data) ? data : [];
}

/** The measurement in progress, { id, brand, done, total }, or null. */
export async function getRunning() {
  if (isMockMode()) return null;
  return (await request("GET", `${BASE}/running`)).data || null;
}

export async function planMeasurement(payload) {
  if (isMockMode()) {
    const { engines } = await mock();
    const questions = payload.config.prompts.length;
    return {
      id: "mock-plan",
      calls: questions * payload.engines.length * payload.runs,
      maxRequests: questions * payload.runs * payload.engines.reduce((n, id) => n + (id === "anthropic" ? 4 : 1), 0),
      questions,
      runs: payload.runs,
      engines: engines.filter((e) => payload.engines.includes(e.id))
    };
  }
  return (await request("POST", `${BASE}/plan`, payload)).data;
}

/** Starts exactly what the plan shows. Sending the same plan again gives back the same run. */
export async function startMeasurement(plan) {
  if (isMockMode()) return { id: "mock-run" };
  return (await request("POST", BASE, { plan: plan.id, confirmCalls: plan.calls })).data;
}

export async function stopMeasurement(id) {
  if (isMockMode()) {
    (await mock()).stopped = true;
    return;
  }
  await request("POST", runPath(id, "/stop"));
}

export async function resumeMeasurement(id, confirmCalls) {
  if (isMockMode()) throw notInMock();
  return (await request("POST", runPath(id, "/resume"), { confirmCalls })).data;
}

export async function importReport(report) {
  if (isMockMode()) throw notInMock();
  return (await request("POST", `${BASE}/import`, report)).data;
}

export async function deleteMeasurement(id) {
  if (isMockMode()) {
    const data = await mock();
    data.history = data.history.filter((e) => e.id !== id);
    return;
  }
  await request("DELETE", runPath(id));
}

/** { status: "running" } or { status: "ready", run }. */
export async function getMeasurement(id) {
  if (isMockMode()) return { status: "ready", run: (await mock()).run };
  const { status, data } = await request("GET", runPath(id));
  return status === 202 ? { status: "running" } : { status: "ready", run: data };
}

export function followMeasurement(id, handlers) {
  if (!isMockMode()) return followEvents(runPath(id, "/events"), id, () => getMeasurement(id), handlers);
  let timer = null;
  let closed = false;
  mock().then((data) => {
    if (closed) return;
    const { results } = data.run.report;
    let i = 0;
    data.stopped = false;
    timer = setInterval(() => {
      if (i >= results.length || data.stopped) {
        clearInterval(timer);
        handlers.onDone({ id: data.run.id });
        return;
      }
      const r = results[i++];
      handlers.onProgress({
        done: i,
        total: results.length,
        engine: r.engine,
        prompt: r.prompt,
        run: r.run,
        outcome: !r.ok ? "not-measured" : r.analysis.mentioned ? "named" : "not-named",
        cited: Boolean(r.analysis?.cited),
        error: r.error,
        t: i * 220
      });
    }, 220);
  });
  return () => {
    closed = true;
    clearInterval(timer);
  };
}
