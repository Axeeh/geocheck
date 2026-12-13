import { askClaudeCode, askCodex, type SpawnCli } from "./cli-engines.js";
import { EngineError } from "./errors.js";
import type { EngineAnswer, EngineId, LocationMode, Source, VisibilityLocation } from "./types.js";

export { EngineError };

/**
 * One adapter per answer engine. Each calls the provider's HTTP API directly
 * (geocheck has no runtime dependencies) with the provider's web search on,
 * and no system prompt, so the answer is as close as an API allows to what a
 * person would get. API answers are not identical to the consumer apps:
 * the report says so. The "cli" engines run a signed-in agent CLI instead
 * (see cli-engines.ts): no API key, no per-call billing.
 */
export interface EngineSpec {
  id: EngineId;
  /** "api": billed per call, needs a key. "cli": a local signed-in CLI, uses the subscription. */
  kind: "api" | "cli";
  label: string;
  /** Environment variables holding the API key, first match wins (API engines). */
  envKeys: string[];
  /** The command a CLI engine runs. */
  command?: string;
  /** For CLI engines a small model keeps a long run inside the subscription limits; "default" leaves it to the CLI. */
  defaultModel: string;
  /** Shown in the report when the engine cannot honour part of the setup. */
  locationNote?: string;
}

export const ENGINES: Record<EngineId, EngineSpec> = {
  openai: { id: "openai", kind: "api", label: "ChatGPT (OpenAI API, web search)", envKeys: ["OPENAI_API_KEY"], defaultModel: "gpt-6.2-astra" },
  perplexity: { id: "perplexity", kind: "api", label: "Perplexity (Agent API, fast)", envKeys: ["PERPLEXITY_API_KEY"], defaultModel: "fast" },
  gemini: {
    id: "gemini", kind: "api", label: "Gemini (Google Search grounding)", envKeys: ["GEMINI_API_KEY", "GOOGLE_API_KEY"], defaultModel: "gemini-4-hydrogen",
    locationNote: "The Gemini API has no location setting: put the city in the question.",
  },
  anthropic: { id: "anthropic", kind: "api", label: "Claude (Anthropic API, web search)", envKeys: ["ANTHROPIC_API_KEY"], defaultModel: "claude-opus-5-5" },
  codex: {
    id: "codex", kind: "cli", label: "ChatGPT (Codex CLI, subscription)", envKeys: [], command: "codex", defaultModel: "gpt-6.1-terra",
    locationNote: "The Codex CLI has no location setting: put the city in the question.",
  },
  "claude-code": {
    id: "claude-code", kind: "cli", label: "Claude (Claude Code CLI, subscription)", envKeys: [], command: "claude", defaultModel: "sonnet",
    locationNote: "The Claude Code CLI has no location setting: put the city in the question.",
  },
};

export interface AskOptions {
  prompt: string;
  model: string;
  apiKey: string;
  location?: VisibilityLocation;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
  /** CLI engines only: replaceable for tests. */
  spawnCli?: SpawnCli;
  /**
   * Optional invocation-wide dispatch gate for multi-turn HTTP continuations
   * (such as Anthropic pause_turn). Returns false when --max-calls is exhausted
   * or the run is stopping.
   */
  reserveContinuation?: () => boolean | Promise<boolean>;
  /** True once the run was stopped: checked right before a continuation is sent. */
  stopped?: () => boolean;
}

type Json = Record<string, unknown>;
const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

function dedupe(sources: Source[]): Source[] {
  const seen = new Set<string>();
  return sources.filter((s) => s.url && !seen.has(s.url) && seen.add(s.url));
}

function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as T;
}

function cleanLocation(location?: VisibilityLocation): VisibilityLocation | undefined {
  if (!location) return undefined;
  const cleaned = compact({
    country: location.country?.trim(),
    region: location.region?.trim(),
    city: location.city?.trim(),
    timezone: location.timezone?.trim(),
  });
  return Object.keys(cleaned).length ? cleaned : undefined;
}

/**
 * Derive how location is applied for an engine from the exact same fields used to build
 * the API request, plus any human-readable caveat for the report.
 */
export function resolveLocationMode(
  engine: EngineId,
  location?: VisibilityLocation,
): { mode: LocationMode; note?: string } {
  const loc = cleanLocation(location);
  const hasAny = Boolean(loc);
  const hasGeo = Boolean(loc && (loc.country || loc.region || loc.city));

  if (engine === "openai") {
    return hasAny
      ? { mode: "api" }
      : { mode: "api_default_us", note: "No location configured: OpenAI web search may default to the US when no location is supplied." };
  }
  if (engine === "anthropic") {
    return { mode: hasAny ? "api" : "prompt_only" };
  }
  if (engine === "perplexity") {
    if (hasGeo) {
      return loc?.timezone
        ? { mode: "api", note: "Perplexity web search ignores location.timezone; country, region and city were sent." }
        : { mode: "api" };
    }
    if (loc?.timezone) {
      return { mode: "prompt_only", note: "Perplexity web search only accepts country, region or city; timezone-only location was not sent." };
    }
    return { mode: "prompt_only" };
  }
  return {
    mode: "prompt_only",
    ...(hasAny && ENGINES[engine].locationNote ? { note: ENGINES[engine].locationNote } : {}),
  };
}

function safeIsoDate(ms: number): string | undefined {
  if (!Number.isFinite(ms)) return undefined;
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function parseRetryAfter(header: string | null): string | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) return safeIsoDate(Date.now() + Math.round(seconds * 1000));
    return undefined;
  }
  return safeIsoDate(Date.parse(trimmed));
}

async function post(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  { fetchImpl = globalThis.fetch, timeoutMs = 120_000 }: Pick<AskOptions, "fetchImpl" | "timeoutMs">,
  partialBilling = false,
): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const err = e as { cause?: { code?: string }; name?: string; message?: string };
    throw new EngineError(`no answer (${err.cause?.code ?? err.name ?? err.message})`, true, { partialBilling });
  }
  const text = await res.text();
  if (!res.ok) {
    let detail = text.slice(0, 200);
    try {
      const j = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      detail = (typeof j.error === "string" ? j.error : j.error?.message) ?? j.message ?? detail;
    } catch { /* keep the raw text */ }
    const retryAt = res.status === 429 ? parseRetryAfter(res.headers.get("retry-after")) : undefined;
    throw new EngineError(
      `HTTP ${res.status}: ${detail}`,
      res.status === 429 || res.status === 408 || res.status >= 500,
      { code: res.status === 429 ? "rate_limit" : "error", partialBilling, ...(retryAt ? { retryAt } : {}) },
    );
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new EngineError("the API answered with something that is not JSON", false, { partialBilling });
  }
}

/** OpenAI Responses API and Perplexity Agent API share this output shape. */
export function parseResponsesOutput(json: Json): { text: string; citations: Source[]; sources: Source[] } {
  const texts: string[] = [];
  const citations: Source[] = [];
  const sources: Source[] = [];
  for (const item of arr(json.output)) {
    if (item.type === "message") {
      for (const part of arr(item.content)) {
        if (part.type !== "output_text") continue;
        texts.push(str(part.text) ?? "");
        for (const a of arr(part.annotations)) {
          if (a.type === "url_citation" && str(a.url)) citations.push(compact({ url: a.url as string, title: str(a.title) }));
        }
      }
    } else if (item.type === "web_search_call") {
      const action = (item.action ?? {}) as Json;
      for (const s of arr(action.sources)) if (str(s.url)) sources.push(compact({ url: s.url as string, title: str(s.title) }));
    } else if (item.type === "search_results") {
      for (const s of arr(item.results)) if (str(s.url)) sources.push(compact({ url: s.url as string, title: str(s.title) }));
    }
  }
  return { text: texts.join("\n").trim(), citations: dedupe(citations), sources: dedupe(sources) };
}

async function askOpenAI(o: AskOptions): Promise<EngineAnswer> {
  const tool: Json = { type: "web_search" };
  const loc = cleanLocation(o.location);
  if (loc) tool.user_location = compact({ type: "approximate", ...loc });
  const json = await post("https://api.openai.com/v1/responses", { authorization: `Bearer ${o.apiKey}` }, {
    model: o.model,
    tools: [tool],
    include: ["web_search_call.action.sources"],
    input: o.prompt,
  }, o);
  if (json.status && json.status !== "completed") throw new EngineError(`response ${String(json.status)}`, false, { partialBilling: true });
  const actualModel = str(json.model);
  return { ...parseResponsesOutput(json), model: actualModel ?? o.model, ...(actualModel ? { actualModel } : {}), httpCalls: 1 };
}

async function askPerplexity(o: AskOptions): Promise<EngineAnswer> {
  const tool: Json = { type: "web_search" };
  const loc = cleanLocation(o.location);
  if (loc && (loc.country || loc.region || loc.city)) {
    tool.user_location = compact({ country: loc.country, region: loc.region, city: loc.city });
  }
  // An id with a slash is a model ("openai/..."); otherwise it is an effort preset such as "fast".
  const target = o.model.includes("/") ? { model: o.model } : { effort: o.model };
  const json = await post("https://api.perplexity.ai/v1/agent", { authorization: `Bearer ${o.apiKey}` }, { ...target, input: o.prompt, tools: [tool] }, o);
  if (json.error) throw new EngineError(String((json.error as Json).message ?? "error"), false);
  if (json.status && json.status !== "completed") throw new EngineError(`response ${String(json.status)}`, false, { partialBilling: true });
  const actualModel = str(json.model);
  return { ...parseResponsesOutput(json), model: actualModel ?? o.model, ...(actualModel ? { actualModel } : {}), httpCalls: 1 };
}

export function parseGemini(json: Json): { text: string; citations: Source[]; sources: Source[] } {
  const candidate = arr(json.candidates)[0];
  if (!candidate) throw new EngineError(`no answer${(json.promptFeedback as Json | undefined)?.blockReason ? ` (blocked: ${String((json.promptFeedback as Json).blockReason)})` : ""}`, false);
  if (candidate.finishReason === "MAX_TOKENS") {
    throw new EngineError("Gemini response truncated at MAX_TOKENS", false, { partialBilling: true });
  }
  const text = arr((candidate.content as Json | undefined)?.parts).map((p) => str(p.text) ?? "").join("").trim();
  const meta = (candidate.groundingMetadata ?? {}) as Json;
  const chunks = arr(meta.groundingChunks).map((c) => (c.web ?? {}) as Json).map((w) => compact({ url: str(w.uri) ?? "", title: str(w.title) }));
  const cited = new Set<number>();
  for (const s of arr(meta.groundingSupports)) for (const i of (s.groundingChunkIndices as number[] | undefined) ?? []) cited.add(i);
  return { text, citations: dedupe(chunks.filter((_, i) => cited.has(i))), sources: dedupe(chunks) };
}

async function askGemini(o: AskOptions): Promise<EngineAnswer> {
  const json = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(o.model)}:generateContent`, { "x-goog-api-key": o.apiKey }, {
    contents: [{ parts: [{ text: o.prompt }] }],
    tools: [{ google_search: {} }],
  }, o);
  const actualModel = str(json.modelVersion);
  return { ...parseGemini(json), model: actualModel ?? o.model, ...(actualModel ? { actualModel } : {}), httpCalls: 1 };
}

export function parseAnthropic(content: Json[]): { text: string; citations: Source[]; sources: Source[] } {
  const texts: string[] = [];
  const citations: Source[] = [];
  const sources: Source[] = [];
  for (const block of content) {
    if (block.type === "text") {
      texts.push(str(block.text) ?? "");
      for (const c of arr(block.citations)) if (c.type === "web_search_result_location" && str(c.url)) citations.push(compact({ url: c.url as string, title: str(c.title) }));
    } else if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
      // A list is a success; an error comes back as a single object.
      for (const r of arr(block.content)) if (r.type === "web_search_result" && str(r.url)) sources.push(compact({ url: r.url as string, title: str(r.title) }));
    }
  }
  return { text: texts.join("").trim(), citations: dedupe(citations), sources: dedupe(sources) };
}

const ANTHROPIC_MAX_TURNS = 4;

/** The most billed requests one answer can take: the Anthropic API can pause a long search and need more turns. */
export const maxRequestsPerAnswer = (engine: EngineId): number => (engine === "anthropic" ? ANTHROPIC_MAX_TURNS : 1);

async function askAnthropic(o: AskOptions): Promise<EngineAnswer> {
  const tool: Json = { type: "web_search_20260209", name: "web_search", max_uses: 5 };
  const loc = cleanLocation(o.location);
  if (loc) tool.user_location = compact({ type: "approximate", ...loc });
  const messages: Json[] = [{ role: "user", content: o.prompt }];
  const allBlocks: Json[] = [];
  let actualModel: string | undefined;
  let httpCalls = 0;

  // Server-side search can pause a long turn: append each paused response unchanged in order.
  for (let attempt = 0; attempt < ANTHROPIC_MAX_TURNS; attempt++) {
    if (attempt > 0 && ((o.reserveContinuation && !(await o.reserveContinuation())) || o.stopped?.())) {
      throw new EngineError("stopped before Anthropic pause_turn continuation", false, {
        code: "budget",
        partialBilling: true,
      });
    }
    const partialBilling = attempt > 0;
    httpCalls++;
    const json = await post("https://api.anthropic.com/v1/messages", { "x-api-key": o.apiKey, "anthropic-version": "2026-10-21" }, {
      model: o.model,
      max_tokens: 16000,
      tools: [tool],
      messages,
    }, o, partialBilling);
    actualModel = str(json.model) ?? actualModel;
    const blocks = arr(json.content);
    allBlocks.push(...blocks);
    if (json.stop_reason === "refusal") {
      throw new EngineError("the model declined to answer", false, { partialBilling: true });
    }
    if (json.stop_reason === "max_tokens") {
      throw new EngineError("Anthropic response truncated at max_tokens", false, { partialBilling: true });
    }
    if (json.stop_reason !== "pause_turn") {
      return { ...parseAnthropic(allBlocks), model: actualModel ?? o.model, ...(actualModel ? { actualModel } : {}), httpCalls };
    }
    if (attempt + 1 >= ANTHROPIC_MAX_TURNS) {
      throw new EngineError(`Anthropic response remained paused after ${ANTHROPIC_MAX_TURNS} turns`, false, {
        partialBilling: true,
      });
    }
    messages.push({ role: "assistant", content: blocks });
  }
  throw new EngineError(`Anthropic response remained paused after ${ANTHROPIC_MAX_TURNS} turns`, false, { partialBilling: true });
}

const ASK: Record<EngineId, (o: AskOptions) => Promise<EngineAnswer>> = {
  openai: askOpenAI,
  perplexity: askPerplexity,
  gemini: askGemini,
  anthropic: askAnthropic,
  codex: askCodex,
  "claude-code": askClaudeCode,
};

/** Ask one engine one question. Throws EngineError. */
export function askEngine(engine: EngineId, options: AskOptions): Promise<EngineAnswer> {
  return ASK[engine](options);
}

/** The API key for an engine from the environment, or undefined. */
export function engineKey(engine: EngineId, env: Record<string, string | undefined> = process.env): string | undefined {
  for (const name of ENGINES[engine].envKeys) if (env[name]) return env[name];
  return undefined;
}
