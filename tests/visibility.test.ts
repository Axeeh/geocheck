import { existsSync } from "node:fs";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeAnswer, compareVisibility, normalizeText, sourceHost, wilson } from "../src/visibility/analyze.js";
import { computePanelHash, readVisibilityConfig, resolvePanel } from "../src/visibility/config.js";
import { askEngine, EngineError, parseAnthropic, parseGemini, parseResponsesOutput } from "../src/visibility/engines.js";
import { NothingMeasuredError, runVisibility } from "../src/visibility/run.js";
import { formatVisibilityMarkdown, formatVisibilityText } from "../src/visibility/report.js";
import { openVisibilityStore } from "../src/visibility/store.js";
import type { EngineAnswer, EngineId, VisibilityConfig } from "../src/visibility/types.js";

const config: VisibilityConfig = readVisibilityConfig({
  brand: "Café Example",
  aliases: ["Example Bakery"],
  domain: "https://www.example.com/",
  competitors: [{ name: "Other Bakery", domain: "other-bakery.example" }, { name: "Corner Bread" }],
  location: { country: "us", city: "Riverside" },
  prompts: ["best bakery in Riverside", "sourdough in Riverside"],
});

const answer = (text: string, citations: string[] = [], sources: string[] = []): EngineAnswer => ({
  text, citations: citations.map((url) => ({ url })), sources: sources.map((url) => ({ url })), model: "m",
});

describe("visibility config", () => {
  it("normalizes the domain and country", () => {
    expect(config.domain).toBe("example.com");
    expect(config.location?.country).toBe("US");
  });
  it("rejects configs that cannot be measured", () => {
    expect(() => readVisibilityConfig({ brand: "X", domain: "example.com", prompts: [] })).toThrow(/prompts/);
    expect(() => readVisibilityConfig({ brand: "X", domain: "not a domain", prompts: ["q"] })).toThrow(/domain/);
    expect(() => readVisibilityConfig({ brand: "X", domain: "example.com", prompts: ["q"], models: { bing: "m" } })).toThrow(/engine/);
    expect(() => readVisibilityConfig({ brand: "X", domain: "example.com", prompts: ["q", "q"] })).toThrow(/duplicates/);
  });
});

describe("analyzeAnswer", () => {
  it("matches names without accents, case or punctuation, as whole words", () => {
    expect(normalizeText("**CAFE  example**!")).toBe(" cafe example ");
    expect(analyzeAnswer(answer("Try **cafe EXAMPLE** on Main St."), config).mentioned).toBe(true);
    expect(analyzeAnswer(answer("Try the Example Bakery."), config).mentioned).toBe(true);
    expect(analyzeAnswer(answer("Visit example.com for hours"), config).mentioned).toBe(true);
    expect(analyzeAnswer(answer("Café Examples Ltd is not us"), config).mentioned).toBe(false);
  });
  it("ranks the brand among the brands named and lists competitors in order", () => {
    const a = analyzeAnswer(answer("1. Other Bakery 2. Corner Bread 3. Café Example"), config);
    expect(a.position).toBe(3);
    expect(a.competitorsMentioned).toEqual(["Other Bakery", "Corner Bread"]);
    expect(analyzeAnswer(answer("Nothing relevant"), config).position).toBeNull();
  });
  it("separates cited from merely consulted, and counts subdomains", () => {
    const cited = analyzeAnswer(answer("Café Example", ["https://shop.example.com/x"]), config);
    expect(cited).toMatchObject({ cited: true, sourced: true });
    const consulted = analyzeAnswer(answer("Other Bakery", ["https://other-bakery.example/"], ["https://www.example.com/"]), config);
    expect(consulted).toMatchObject({ mentioned: false, cited: false, sourced: true, competitorsCited: ["Other Bakery"] });
    expect(analyzeAnswer(answer("x", ["https://notexample.com/"]), config).cited).toBe(false);
  });
  it("reads Gemini redirect citations through their domain title", () => {
    expect(sourceHost({ url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc", title: "example.com" })).toBe("example.com");
    expect(sourceHost({ url: "not a url" })).toBeNull();
  });
});

describe("wilson", () => {
  it("gives wide intervals for small samples and none for no sample", () => {
    const small = wilson(1, 2)!;
    expect(small.low).toBeLessThan(0.2);
    expect(small.high).toBeGreaterThan(0.8);
    expect(wilson(0, 0)).toBeNull();
    expect(wilson(0, 10)!.low).toBe(0);
  });
});

describe("engine parsers", () => {
  it("parses Responses-style output (OpenAI, Perplexity)", () => {
    const parsed = parseResponsesOutput({ output: [
      { type: "web_search_call", action: { type: "search", sources: [{ type: "url", url: "https://a.example/" }] } },
      { type: "search_results", results: [{ url: "https://b.example/", title: "B" }] },
      { type: "message", content: [{ type: "output_text", text: "Answer", annotations: [{ type: "url_citation", url: "https://example.com/", title: "Us" }, { type: "url_citation", url: "https://example.com/" }] }] },
    ] });
    expect(parsed).toEqual({ text: "Answer", citations: [{ url: "https://example.com/", title: "Us" }], sources: [{ url: "https://a.example/" }, { url: "https://b.example/", title: "B" }] });
  });
  it("parses Gemini grounding: cited chunks are the ones supporting text", () => {
    const parsed = parseGemini({ candidates: [{ content: { parts: [{ text: "Hello " }, { text: "world" }] }, groundingMetadata: {
      groundingChunks: [{ web: { uri: "https://r/1", title: "example.com" } }, { web: { uri: "https://r/2", title: "b.example" } }],
      groundingSupports: [{ segment: { text: "Hello" }, groundingChunkIndices: [1] }],
    } }] });
    expect(parsed.text).toBe("Hello world");
    expect(parsed.citations.map((c) => c.title)).toEqual(["b.example"]);
    expect(parsed.sources).toHaveLength(2);
    expect(() => parseGemini({ promptFeedback: { blockReason: "SAFETY" } })).toThrow(/SAFETY/);
  });
  it("parses Anthropic text citations and search results, ignoring error results", () => {
    const parsed = parseAnthropic([
      { type: "server_tool_use", name: "web_search" },
      { type: "web_search_tool_result", content: [{ type: "web_search_result", url: "https://a.example/", title: "A" }] },
      { type: "web_search_tool_result", content: { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" } },
      { type: "text", text: "Café Example ", citations: [{ type: "web_search_result_location", url: "https://example.com/", title: "Us", cited_text: "..." }] },
      { type: "text", text: "is good." },
    ]);
    expect(parsed).toEqual({ text: "Café Example is good.", citations: [{ url: "https://example.com/", title: "Us" }], sources: [{ url: "https://a.example/", title: "A" }] });
  });
});

describe("askEngine requests", () => {
  const capture = (responses: unknown[]) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const next = responses.shift() as { status?: number; body: unknown };
      return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
  };
  const body = (init: RequestInit) => JSON.parse(String(init.body));

  it("sends OpenAI web search with location and asks for all sources", async () => {
    const { calls, fetchImpl } = capture([{ body: { status: "completed", model: "m1", output: [{ type: "message", content: [{ type: "output_text", text: "Hi", annotations: [] }] }] } }]);
    const a = await askEngine("openai", { prompt: "q", model: "m1", apiKey: "k", location: config.location, fetchImpl });
    expect(a).toMatchObject({ text: "Hi", model: "m1" });
    expect(calls[0].url).toBe("https://api.openai.com/v1/responses");
    expect(body(calls[0].init)).toMatchObject({ model: "m1", input: "q", include: ["web_search_call.action.sources"], tools: [{ type: "web_search", user_location: { type: "approximate", country: "US", city: "Riverside" } }] });
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe("Bearer k");
  });
  it("sends Perplexity an effort preset or a model", async () => {
    const ok = { body: { status: "completed", output: [] } };
    const { calls, fetchImpl } = capture([ok, ok]);
    await askEngine("perplexity", { prompt: "q", model: "fast", apiKey: "k", fetchImpl });
    await askEngine("perplexity", { prompt: "q", model: "openai/some-model", apiKey: "k", fetchImpl });
    expect(body(calls[0].init)).toMatchObject({ effort: "fast", tools: [{ type: "web_search" }] });
    expect(body(calls[1].init)).toMatchObject({ model: "openai/some-model" });
  });
  it("sends Gemini the google_search tool with the key in a header, not the URL", async () => {
    const { calls, fetchImpl } = capture([{ body: { candidates: [{ content: { parts: [{ text: "ok" }] } }] } }]);
    await askEngine("gemini", { prompt: "q", model: "g", apiKey: "secret", fetchImpl });
    expect(calls[0].url).not.toContain("secret");
    expect((calls[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe("secret");
    expect(body(calls[0].init).tools).toEqual([{ google_search: {} }]);
  });
  it("continues an Anthropic turn paused by server-side search", async () => {
    const { calls, fetchImpl } = capture([
      { body: { model: "c", stop_reason: "pause_turn", content: [{ type: "server_tool_use", name: "web_search" }] } },
      { body: { model: "c", stop_reason: "end_turn", content: [{ type: "text", text: "Done" }] } },
    ]);
    const a = await askEngine("anthropic", { prompt: "q", model: "c", apiKey: "k", location: config.location, fetchImpl });
    expect(a.text).toBe("Done");
    expect(calls).toHaveLength(2);
    const second = body(calls[1].init);
    expect(second.messages).toHaveLength(2);
    expect(second.messages[1].role).toBe("assistant");
    expect(second.tools[0]).toMatchObject({ type: "web_search_20260209", user_location: { type: "approximate", country: "US" } });
    expect((calls[0].init.headers as Record<string, string>)["anthropic-version"]).toBeTruthy();
  });
  it("marks rate limits retryable and bad requests final", async () => {
    const { fetchImpl } = capture([{ status: 429, body: { error: { message: "slow down" } } }, { status: 400, body: { error: { message: "bad model" } } }]);
    const first = await askEngine("openai", { prompt: "q", model: "m", apiKey: "k", fetchImpl }).catch((e) => e);
    expect(first).toBeInstanceOf(EngineError);
    expect(first).toMatchObject({ retryable: true, message: "HTTP 429: slow down" });
    const second = await askEngine("openai", { prompt: "q", model: "m", apiKey: "k", fetchImpl }).catch((e) => e);
    expect(second).toMatchObject({ retryable: false });
  });
});

describe("runVisibility", () => {
  const fakeAsk = (answers: Partial<Record<EngineId, (prompt: string) => EngineAnswer | Error>>) =>
    async (engine: EngineId, o: { prompt: string }) => {
      const r = answers[engine]!(o.prompt);
      if (r instanceof Error) throw r;
      return r;
    };

  it("summarizes answers and leaves failed calls out of every rate", async () => {
    let flaky = 0;
    const report = await runVisibility({
      config,
      engines: [{ id: "openai", apiKey: "k" }, { id: "anthropic", apiKey: "k" }],
      runs: 2,
      retryDelayMs: 0,
      now: () => new Date("2026-12-01T00:00:00Z"),
      ask: fakeAsk({
        openai: (p) => (p.startsWith("best") ? answer("Café Example and Other Bakery", ["https://example.com/"]) : answer("Other Bakery", ["https://other-bakery.example/"])),
        anthropic: () => (flaky++ % 2 ? answer("Corner Bread then Café Example") : new EngineError("HTTP 400: bad", false)),
        perplexity: () => new Error("unused"),
        gemini: () => new Error("unused"),
      }) as never,
    });
    expect(report.results).toHaveLength(8);
    expect(report.summary.overall.failed).toBe(2);
    expect(report.summary.overall.answers).toBe(6);
    expect(report.summary.byEngine.openai!.mentionRate!.value).toBe(0.5);
    expect(report.summary.byEngine.openai!.citationRate!.value).toBe(0.5);
    expect(report.summary.byEngine.anthropic!.avgPosition).toBe(2);
    expect(report.summary.competitors.find((c) => c.name === "Other Bakery")!.citationRate).toBeCloseTo(2 / 6, 3);
    expect(report.summary.topDomains.map((d) => d.owner)).toEqual(expect.arrayContaining(["you", "competitor"]));
    expect(formatVisibilityText(report)).toContain("calls failed and are left out");
    expect(formatVisibilityMarkdown(report)).toContain("# AI visibility: Café Example");
  });

  it("retries rate limits, then reports the call as failed", async () => {
    let calls = 0;
    const report = await runVisibility({
      config: { ...config, prompts: ["q"] },
      engines: [{ id: "openai", apiKey: "k" }, { id: "gemini", apiKey: "k" }],
      retries: 2,
      retryDelayMs: 0,
      ask: fakeAsk({
        openai: () => (calls++ < 2 ? new EngineError("HTTP 429", true) : answer("Café Example")),
        gemini: () => new EngineError("HTTP 503", true),
        perplexity: () => new Error("unused"),
        anthropic: () => new Error("unused"),
      }) as never,
    });
    expect(calls).toBe(3);
    expect(report.results.find((r) => r.engine === "openai")!.ok).toBe(true);
    expect(report.results.find((r) => r.engine === "gemini")).toMatchObject({ ok: false, error: "HTTP 503" });
  });

  it("refuses to report when nothing was measured", async () => {
    await expect(runVisibility({
      config, engines: [{ id: "openai", apiKey: "k" }], retries: 0,
      ask: async () => { throw new EngineError("HTTP 401: bad key", false); },
    })).rejects.toBeInstanceOf(NothingMeasuredError);
  });

  it("compares with a baseline and flags small changes as noise", async () => {
    const make = (mentioned: boolean, runs: number) => runVisibility({
      config, engines: [{ id: "openai", apiKey: "k" }], runs,
      ask: async () => answer(mentioned ? "Café Example" : "Other Bakery"),
    });
    const before = await make(false, 20), after = await make(true, 20);
    const c = compareVisibility(before, after);
    const overall = c.changes.find((x) => x.scope === "overall" && x.metric === "mentionRate")!;
    expect(overall).toMatchObject({ before: 0, after: 1, delta: 100, significant: true });
    expect(c.gained).toEqual(config.prompts);
    const tiny = compareVisibility(await make(false, 1), await make(true, 1));
    expect(tiny.changes.find((x) => x.scope === "overall" && x.metric === "mentionRate")!.significant).toBe(false);
    expect(() => compareVisibility({ ...before, domain: "other.example" }, after)).toThrow(/different domains/);
  });

  it("defaults retries to 0 so billable API errors are not silently replayed", async () => {
    let calls = 0;
    await expect(runVisibility({
      config: { ...config, prompts: ["q"] },
      engines: [{ id: "openai", apiKey: "k" }],
      ask: async () => {
        calls++;
        throw new EngineError("HTTP 503: busy", true);
      },
    })).rejects.toBeInstanceOf(NothingMeasuredError);
    expect(calls).toBe(1);
  });

  it("saves and resumes atomically with --dir, --max-calls, and concurrent cap enforcement", async () => {
    const dir = await mkdtemp(join(tmpdir(), "geocheck-vis-run-"));
    try {
      const cfg = readVisibilityConfig({
        brand: "Café Example",
        domain: "example.com",
        panelVersion: "v1",
        prompts: [
          { id: "d1", text: "best bakery in Riverside", kind: "discovery" },
          { id: "d2", text: "sourdough in Riverside", kind: "discovery" },
          { id: "c1", text: "national coffee chain", kind: "control" },
          { id: "b1", text: "What do you know about Café Example?", kind: "brand" },
        ],
      });

      let calls = 0;
      const first = await runVisibility({
        config: cfg,
        engines: [{ id: "openai", apiKey: "k", model: "m-req" }],
        runs: 1,
        concurrency: 4,
        dir,
        maxCalls: 2,
        ask: async (_engine, o) => {
          const callNumber = ++calls;
          await new Promise((r) => setTimeout(r, 10));
          return { ...answer(`Try Café Example for ${o.prompt}`), model: "m-v1", actualModel: callNumber === 1 ? "m-v1" : "m-v2" };
        },
      });
      expect(calls).toBe(2);
      expect(first.counts).toMatchObject({
        planned: 4,
        attempted: 2,
        completed: 2,
        failed: 0,
        rateLimited: 0,
        pending: 0,
        skippedByCap: 2,
        httpCalls: 2,
        stoppedByCap: true,
      });
      expect(first.panelVersion).toBe("v1");
      expect(first.panelHash).toBe(computePanelHash(cfg));
      expect(first.engines[0].actualModels).toEqual(["m-v1", "m-v2"]);
      expect(formatVisibilityText(first)).toContain("4 planned, 2 attempted, 2 measured (2 provider calls)");
      expect(formatVisibilityText(first)).toContain("provider reported multiple models");
      expect(formatVisibilityMarkdown(first)).toContain("[control]");

      // Resume to finish the remaining 2 slots
      calls = 0;
      const second = await runVisibility({
        config: cfg,
        engines: [{ id: "openai", apiKey: "k", model: "m-req" }],
        runs: 1,
        dir,
        ask: async (_engine, o) => {
          calls++;
          return { ...answer(`Café Example answers ${o.prompt}`), model: "m-v2", actualModel: "m-v2" };
        },
      });
      expect(calls).toBe(2);
      expect(second.counts).toMatchObject({ planned: 4, attempted: 4, completed: 4, stoppedByCap: false, httpCalls: 2 });

      // Third resume does 0 calls and reports 0 provider calls in both text and Markdown
      calls = 0;
      const third = await runVisibility({
        config: cfg,
        engines: [{ id: "openai", apiKey: "k", model: "m-req" }],
        runs: 1,
        dir,
        ask: async () => {
          calls++;
          return answer("unused");
        },
      });
      expect(calls).toBe(0);
      expect(third.summary.overall.answers).toBe(4);
      expect(third.counts?.httpCalls).toBe(0);
      expect(formatVisibilityText(third)).toContain("(0 provider calls)");
      expect(formatVisibilityMarkdown(third)).toContain("(0 provider calls)");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("pauses a rate-limited engine without counting it as failed, continues other engines, and auto-resumes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "geocheck-vis-rl-"));
    try {
      const cfg = readVisibilityConfig({
        brand: "Café Example",
        domain: "example.com",
        prompts: ["q1", "q2", "q3"],
      });
      const seenOpenAi: string[] = [];
      const seenAnthropic: string[] = [];

      const first = await runVisibility({
        config: cfg,
        engines: [{ id: "openai", apiKey: "k" }, { id: "anthropic", apiKey: "k" }],
        runs: 1,
        concurrency: 1,
        dir,
        ask: async (engine, o) => {
          if (engine === "openai") {
            seenOpenAi.push(o.prompt);
            if (o.prompt === "q2") throw new EngineError("HTTP 429: slow down", true, { code: "rate_limit" });
            return answer("Café Example");
          }
          seenAnthropic.push(o.prompt);
          return answer("Other Bakery");
        },
      });
      expect(seenOpenAi).toEqual(["q1", "q2"]); // q3 paused after q2 hit rate_limit
      expect(seenAnthropic).toEqual(["q1", "q2", "q3"]); // other engine continues
      expect(first.counts).toMatchObject({ planned: 6, completed: 4, failed: 0, rateLimited: 1 });
      expect(first.summary.overall.failed).toBe(0);
      expect(formatVisibilityText(first)).toContain("hit a rate or subscription limit");

      // Resume automatically retries q2 (rate_limited) and runs q3 (unattempted), skipping completed records
      const resumeCalls: string[] = [];
      const resumed = await runVisibility({
        config: cfg,
        engines: [{ id: "openai", apiKey: "k" }, { id: "anthropic", apiKey: "k" }],
        runs: 1,
        concurrency: 1,
        dir,
        ask: async (engine, o) => {
          resumeCalls.push(`${engine}:${o.prompt}`);
          return answer("Café Example");
        },
      });
      expect(resumeCalls).toEqual(["openai:q2", "openai:q3"]);
      expect(resumed.counts).toMatchObject({ planned: 6, completed: 6, failed: 0, rateLimited: 0 });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keeps pending and error records out of auto-resume unless retryErrors is enabled", async () => {
    const dir = await mkdtemp(join(tmpdir(), "geocheck-vis-err-"));
    try {
      const cfg = readVisibilityConfig({
        brand: "Café Example",
        domain: "example.com",
        prompts: ["q1", "q2", "q3"],
      });
      const panel = resolvePanel(cfg);
      const store = await openVisibilityStore(dir, {
        schemaVersion: 1,
        panelHash: computePanelHash(cfg),
        runs: 1,
        engines: [{ id: "openai", kind: "api", requestedModel: "m", locationMode: "api_default_us" }],
      });
      await store.write({ engine: "openai", promptId: panel[0].id, run: 1, state: "completed", answer: answer("Café Example"), updatedAt: "2026-12-08T10:00:00.000Z" });
      await store.write({ engine: "openai", promptId: panel[1].id, run: 1, state: "pending", updatedAt: "2026-12-08T10:00:01.000Z" });
      await store.write({ engine: "openai", promptId: panel[2].id, run: 1, state: "error", error: "HTTP 500: boom", updatedAt: "2026-12-08T10:00:02.000Z" });
      await store.close();

      let calls = 0;
      const noRetry = await runVisibility({
        config: cfg,
        engines: [{ id: "openai", apiKey: "k", model: "m" }],
        runs: 1,
        dir,
        ask: async () => { calls++; return answer("Café Example"); },
      });
      expect(calls).toBe(0);
      expect(noRetry.counts).toMatchObject({ completed: 1, pending: 1, failed: 1 });
      expect(formatVisibilityText(noRetry)).toContain("still pending from an interrupted run");

      const withRetry = await runVisibility({
        config: cfg,
        engines: [{ id: "openai", apiKey: "k", model: "m" }],
        runs: 1,
        dir,
        retryErrors: true,
        ask: async () => { calls++; return answer("Café Example"); },
      });
      expect(calls).toBe(2);
      expect(withRetry.counts).toMatchObject({ completed: 3, pending: 0, failed: 0 });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("enforces --max-calls across Anthropic pause_turn continuations and marks turn-2 429 as error", async () => {
    const dir = await mkdtemp(join(tmpdir(), "geocheck-vis-anth-"));
    try {
      const cfg = readVisibilityConfig({
        brand: "Café Example",
        domain: "example.com",
        prompts: ["q1", "q2"],
      });
      // First call succeeds immediately (1 HTTP call), second hits pause_turn and gets capped before turn 2
      const responses = [
        { status: 200, body: { model: "claude-1", stop_reason: "end_turn", content: [{ type: "text", text: "Café Example" }] } },
        { status: 200, body: { model: "claude-1", stop_reason: "pause_turn", content: [{ type: "server_tool_use", name: "web_search" }] } },
      ];
      let fetchCalls = 0;
      const fetchImpl = (async () => {
        fetchCalls++;
        const next = responses.shift()!;
        return new Response(JSON.stringify(next.body), { status: next.status });
      }) as unknown as typeof fetch;

      const report = await runVisibility({
        config: cfg,
        engines: [{ id: "anthropic", apiKey: "k", model: "claude-1" }],
        runs: 1,
        concurrency: 1,
        dir,
        maxCalls: 2,
        fetchImpl,
      });
      expect(fetchCalls).toBe(2);
      expect(report.counts).toMatchObject({ completed: 1, failed: 1, stoppedByCap: true, httpCalls: 2 });
      expect(report.results.find((r) => r.prompt === "q2")).toMatchObject({ ok: false, state: "error" });

      // Retrying q2 where turn 1 pauses and turn 2 returns 429 must store state: "error" (partialBilling), NOT rate_limited
      const responses2 = [
        { status: 200, body: { model: "claude-1", stop_reason: "pause_turn", content: [{ type: "server_tool_use", name: "web_search" }] } },
        { status: 429, body: { error: { message: "rate limited on turn 2" } } },
      ];
      const fetchImpl2 = (async () => {
        const next = responses2.shift()!;
        return new Response(JSON.stringify(next.body), { status: next.status });
      }) as unknown as typeof fetch;

      const report2 = await runVisibility({
        config: cfg,
        engines: [{ id: "anthropic", apiKey: "k", model: "claude-1" }],
        runs: 1,
        concurrency: 1,
        dir,
        retryErrors: true,
        fetchImpl: fetchImpl2,
      });
      expect(report2.results.find((r) => r.prompt === "q2")).toMatchObject({ ok: false, state: "error" });
      expect(report2.counts?.rateLimited).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("attributes job-local httpCalls accurately under concurrency and enforces direct library normalization & anti-leak", async () => {
    const seenPrompts: string[] = [];
    const seenCountries: (string | undefined)[] = [];
    const report = await runVisibility({
      config: {
        brand: " Café Example ",
        domain: "WWW.EXAMPLE.COM",
        location: { country: "us" },
        prompts: [" a ", " b ", " c "],
      },
      engines: [{ id: "openai", apiKey: "k" }],
      concurrency: 2,
      ask: async (_engine, o) => {
        seenPrompts.push(o.prompt);
        seenCountries.push(o.location?.country);
        await new Promise((r) => setTimeout(r, 15));
        return answer(`Café Example for ${o.prompt}`);
      },
    });
    expect(seenPrompts.sort()).toEqual(["a", "b", "c"]);
    expect(seenCountries).toEqual(["US", "US", "US"]);
    expect(report.counts?.httpCalls).toBe(3);
    expect(report.results.map((r) => r.httpCalls)).toEqual([1, 1, 1]);
    expect(report.summary.byPrompt.map((p) => p.byEngine.openai?.answers)).toEqual([1, 1, 1]);

    // Direct library callers cannot bypass typed discovery anti-leak
    let called = false;
    await expect(runVisibility({
      config: {
        brand: "Café Example",
        domain: "example.com",
        prompts: ["is Café Example good?"],
        panel: [{ id: "d1", text: "is Café Example good?", kind: "discovery" }],
      },
      engines: [{ id: "openai", apiKey: "k" }],
      ask: async () => { called = true; return answer("x"); },
    })).rejects.toThrow(/Discovery prompt "d1"/);
    expect(called).toBe(false);
  });

  it("blocks same-engine dispatch after a rate limit during pending write, releases cap slots to eligible engines, and preserves uncertainty across resumes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "geocheck-vis-race-"));
    try {
      // Case A: same-engine race + cap release:
      // maxCalls = 2, concurrency = 2, prompts = [q1, q2] on [openai, anthropic] (with openai q1, openai q2 first via runs/order).
      // Use single prompt? Order is run -> prompt -> engine, so prompts: ["q1", "q2"], engines: ["openai"] for exact same-engine race first:
      let renameCount = 0;
      let releaseSecondPending!: () => void;
      const secondPendingGate = new Promise<void>((r) => { releaseSecondPending = r; });
      let notifySecondPending!: () => void;
      const secondPendingReady = new Promise<void>((r) => { notifySecondPending = r; });

      const dispatched: string[] = [];
      const cfgSame = readVisibilityConfig({ brand: "Café Example", domain: "example.com", prompts: ["q1", "q2"] });
      await expect(runVisibility({
        config: cfgSame,
        engines: [{ id: "openai", apiKey: "k" }],
        concurrency: 2,
        dir,
        storeOptions: {
          renameImpl: async (oldPath, newPath) => {
            if (newPath.includes("records")) {
              renameCount++;
              // Gate openai:q2's pending write while openai:q1 hits rate_limit
              if (renameCount === 2) {
                notifySecondPending();
                await secondPendingGate;
              }
            }
            await rename(oldPath, newPath);
          },
        },
        ask: async (_engine, o) => {
          dispatched.push(o.prompt);
          await secondPendingReady;
          releaseSecondPending();
          throw new EngineError("HTTP 429: limit", true, { code: "rate_limit" });
        },
      })).rejects.toBeInstanceOf(NothingMeasuredError);
      // openai:q2 must NOT have dispatched and its pending file must have been rolled back
      expect(dispatched).toEqual(["q1"]);
      const checkSame = await openVisibilityStore(dir, {
        schemaVersion: 1,
        panelHash: computePanelHash(cfgSame),
        runs: 1,
        engines: [{ id: "openai", kind: "api", requestedModel: "gpt-6.2-astra", locationMode: "api_default_us" }],
      });
      const sameStored = await checkSame.list();
      expect(sameStored).toHaveLength(1);
      expect(sameStored[0].state).toBe("rate_limited");
      await checkSame.close();

      // Case B: released reservation from paused openai slot must NOT starve eligible anthropic slot under maxCalls: 2
      const dirCap = await mkdtemp(join(tmpdir(), "geocheck-vis-caprel-"));
      try {
        const cfgCap = readVisibilityConfig({ brand: "Café Example", domain: "example.com", prompts: ["q1", "q2"] });
        // Job order: 0=openai:q1, 1=anthropic:q1, 2=openai:q2, 3=anthropic:q2.
        // Pre-seed anthropic:q1 as completed so concurrency 2 picks 0=openai:q1 and 2=openai:q2 simultaneously while 3=anthropic:q2 waits!
        const seedPanel = resolvePanel(cfgCap);
        const seed = await openVisibilityStore(dirCap, {
          schemaVersion: 1,
          panelHash: computePanelHash(cfgCap),
          runs: 1,
          engines: [
            { id: "openai", kind: "api", requestedModel: "gpt-6.2-astra", locationMode: "api_default_us" },
            { id: "anthropic", kind: "api", requestedModel: "claude-opus-5-5", locationMode: "prompt_only" },
          ],
        });
        await seed.write({
          engine: "anthropic",
          promptId: seedPanel[0].id,
          run: 1,
          state: "completed",
          answer: answer("Café Example"),
          updatedAt: "2026-12-08T10:00:00.000Z",
        });
        await seed.close();

        let capRenames = 0;
        let releaseCapPending!: () => void;
        const capPendingGate = new Promise<void>((r) => { releaseCapPending = r; });
        let notifyCapPending!: () => void;
        const capPendingReady = new Promise<void>((r) => { notifyCapPending = r; });

        const capDispatched: string[] = [];
        const capReport = await runVisibility({
          config: cfgCap,
          engines: [{ id: "openai", apiKey: "k" }, { id: "anthropic", apiKey: "k" }],
          concurrency: 2,
          maxCalls: 2,
          dir: dirCap,
          storeOptions: {
            renameImpl: async (oldPath, newPath) => {
              if (newPath.includes("records")) {
                capRenames++;
                if (capRenames === 2) {
                  notifyCapPending();
                  await capPendingGate;
                }
              }
              await rename(oldPath, newPath);
            },
          },
          ask: async (engine, o) => {
            capDispatched.push(`${engine}:${o.prompt}`);
            if (engine === "openai" && o.prompt === "q1") {
              await capPendingReady;
              setTimeout(() => releaseCapPending(), 15);
              throw new EngineError("HTTP 429: limit", true, { code: "rate_limit" });
            }
            return answer("Café Example");
          },
        });
        // openai:q2 releases its reservation, so anthropic:q2 MUST acquire call #2 and complete!
        expect(capDispatched).toEqual(["openai:q1", "anthropic:q2"]);
        expect(capReport.counts).toMatchObject({
          httpCalls: 2,
          completed: 2,
          rateLimited: 1,
          deferredByRateLimit: 1,
          skippedByCap: 0,
          stoppedByCap: false,
        });
      } finally {
        await rm(dirCap, { recursive: true, force: true });
      }

      // Case B2: Anthropic pause_turn continuation waits for a released pending OpenAI reservation under maxCalls: 3
      const dirCont = await mkdtemp(join(tmpdir(), "geocheck-vis-contwait-"));
      try {
        const cfgCont = readVisibilityConfig({ brand: "Café Example", domain: "example.com", prompts: ["q1", "q2"] });
        // Job order: 0=openai:q1, 1=anthropic:q1, 2=openai:q2, 3=anthropic:q2.
        // With concurrency 3, maxCalls 3:
        // - Job 0 (openai:q1) reserves #1, hits 429 after job 2 enters pending write
        // - Job 1 (anthropic:q1) reserves #2, receives pause_turn and requests continuation while job 2 holds #3 pending
        // - Job 2 (openai:q2) finishes pending write, sees openai paused, releases #3 -> anthropic:q1 continuation MUST succeed!
        let contRenames = 0;
        let releaseThirdPending!: () => void;
        const thirdPendingGate = new Promise<void>((r) => { releaseThirdPending = r; });
        let notifyThirdPending!: () => void;
        const thirdPendingReady = new Promise<void>((r) => { notifyThirdPending = r; });
        let anthTurn = 0;

        const contReport = await runVisibility({
          config: cfgCont,
          engines: [{ id: "openai", apiKey: "k" }, { id: "anthropic", apiKey: "k" }],
          concurrency: 3,
          maxCalls: 3,
          dir: dirCont,
          storeOptions: {
            renameImpl: async (oldPath, newPath) => {
              if (newPath.includes("records")) {
                contRenames++;
                if (contRenames === 3) {
                  notifyThirdPending();
                  await thirdPendingGate;
                }
              }
              await rename(oldPath, newPath);
            },
          },
          fetchImpl: (async (url: string) => {
            if (url.includes("openai.com")) {
              await thirdPendingReady;
              setTimeout(() => releaseThirdPending(), 15);
              return new Response(JSON.stringify({ error: { message: "rate limit" } }), { status: 429 });
            }
            anthTurn++;
            if (anthTurn === 1) {
              await thirdPendingReady;
              return new Response(JSON.stringify({
                model: "claude-1",
                stop_reason: "pause_turn",
                content: [{ type: "server_tool_use", name: "web_search" }],
              }), { status: 200 });
            }
            return new Response(JSON.stringify({
              model: "claude-1",
              stop_reason: "end_turn",
              content: [{ type: "text", text: "Café Example" }],
            }), { status: 200 });
          }) as unknown as typeof fetch,
        });
        expect(contReport.counts).toMatchObject({
          httpCalls: 3,
          completed: 1,
          failed: 0,
          rateLimited: 1,
          deferredByRateLimit: 1,
          skippedByCap: 1,
          stoppedByCap: true,
        });
        expect(contReport.results.find((r) => r.engine === "anthropic" && r.prompt === "q1")).toMatchObject({
          ok: true,
          state: "completed",
          httpCalls: 2,
        });
      } finally {
        await rm(dirCont, { recursive: true, force: true });
      }

      // Case C: timeout -> stored as error -> retryErrors resume gets 429 -> MUST stay `error`, NOT auto-replayed on next ordinary resume
      const dir2 = await mkdtemp(join(tmpdir(), "geocheck-vis-uncertain-"));
      try {
        const cfgSingle = readVisibilityConfig({ brand: "Café Example", domain: "example.com", prompts: ["q1"] });
        await expect(runVisibility({
          config: cfgSingle,
          engines: [{ id: "openai", apiKey: "k" }],
          dir: dir2,
          ask: async () => { throw new EngineError("no answer (TimeoutError)", true); },
        })).rejects.toBeInstanceOf(NothingMeasuredError);
        expect(existsSync(join(dir2, ".lock"))).toBe(false);

        // Explicit --retry-errors resume hits a clean 429 -> must remain `error`, never downgrade to `rate_limited`
        await expect(runVisibility({
          config: cfgSingle,
          engines: [{ id: "openai", apiKey: "k" }],
          dir: dir2,
          retryErrors: true,
          ask: async () => { throw new EngineError("HTTP 429: limit", true, { code: "rate_limit" }); },
        })).rejects.toBeInstanceOf(NothingMeasuredError);

        // Next ordinary resume (without --retry-errors) MUST NOT call the provider!
        let ordinaryCalls = 0;
        await expect(runVisibility({
          config: cfgSingle,
          engines: [{ id: "openai", apiKey: "k" }],
          dir: dir2,
          ask: async () => { ordinaryCalls++; return answer("Café Example"); },
        })).rejects.toBeInstanceOf(NothingMeasuredError);
        expect(ordinaryCalls).toBe(0);

        const reopened = await openVisibilityStore(dir2, {
          schemaVersion: 1,
          panelHash: computePanelHash(cfgSingle),
          runs: 1,
          engines: [{ id: "openai", kind: "api", requestedModel: "gpt-6.2-astra", locationMode: "api_default_us" }],
        });
        const stored = await reopened.list();
        expect(stored).toHaveLength(1);
        expect(stored[0].state).toBe("error");
        await reopened.close();
      } finally {
        await rm(dir2, { recursive: true, force: true });
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("holds .lock until active workers settle on fatal store error and then releases cleanly", async () => {
    const dir = await mkdtemp(join(tmpdir(), "geocheck-vis-lock-"));
    try {
      const cfg = readVisibilityConfig({ brand: "Café Example", domain: "example.com", prompts: ["q1", "q2"] });
      let recordRenames = 0;
      let worker1SawLockHeld = false;
      let worker2Failed!: () => void;
      const worker2FailedSignal = new Promise<void>((r) => { worker2Failed = r; });

      await expect(runVisibility({
        config: cfg,
        engines: [{ id: "openai", apiKey: "k" }],
        concurrency: 2,
        dir,
        storeOptions: {
          renameImpl: async (oldPath, newPath) => {
            if (newPath.includes("records")) {
              recordRenames++;
              // Fail the 2nd pending write (worker 2) fatally while worker 1 is mid-flight in ask()
              if (recordRenames === 2) {
                worker2Failed();
                throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
              }
            }
            await rename(oldPath, newPath);
          },
        },
        ask: async () => {
          await worker2FailedSignal;
          await new Promise((r) => setTimeout(r, 20));
          worker1SawLockHeld = existsSync(join(dir, ".lock"));
          return answer("Café Example");
        },
      })).rejects.toThrow(/disk full/);

      expect(worker1SawLockHeld).toBe(true);
      expect(existsSync(join(dir, ".lock"))).toBe(false);

      // Immediate reopen must succeed
      const reopened = await openVisibilityStore(dir, {
        schemaVersion: 1,
        panelHash: computePanelHash(cfg),
        runs: 1,
        engines: [{ id: "openai", kind: "api", requestedModel: "gpt-6.2-astra", locationMode: "api_default_us" }],
      });
      await reopened.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keeps baseline comparisons honest across partial coverage and mixed API/CLI channels", async () => {
    const prompts20 = Array.from({ length: 20 }, (_, i) => `question ${i + 1}`);
    const cfg20 = readVisibilityConfig({ brand: "Café Example", domain: "example.com", prompts: prompts20 });

    // 10-question capped subset vs 20-question complete run where shared 10 answers are identical
    const capped = await runVisibility({
      config: cfg20,
      engines: [{ id: "openai", apiKey: "k" }],
      concurrency: 1,
      maxCalls: 10,
      ask: async (_e, o) => answer(Number(o.prompt.split(" ")[1]) <= 10 ? "Café Example" : "Other Bakery"),
    });
    const full = await runVisibility({
      config: cfg20,
      engines: [{ id: "openai", apiKey: "k" }],
      concurrency: 1,
      ask: async (_e, o) => answer(Number(o.prompt.split(" ")[1]) <= 10 ? "Café Example" : "Other Bakery"),
    });
    const partialCmp = compareVisibility(capped, full);
    const overallChange = partialCmp.changes.find((c) => c.scope === "overall" && c.metric === "mentionRate")!;
    expect(overallChange).toMatchObject({ before: 1, after: 1, delta: 0, significant: false });
    expect(partialCmp.warnings?.some((w) => w.includes("shared measured"))).toBe(true);

    // Mixed API + CLI baseline vs CLI-only run with identical CLI answers
    const cfg2 = readVisibilityConfig({ brand: "Café Example", domain: "example.com", prompts: ["q1", "q2"] });
    const mixed = await runVisibility({
      config: cfg2,
      engines: [{ id: "openai", apiKey: "k" }, { id: "codex", apiKey: "" }],
      runs: 10,
      ask: async (engine) => answer(engine === "openai" ? "Café Example" : "Other Bakery"),
    });
    const cliOnly = await runVisibility({
      config: cfg2,
      engines: [{ id: "codex", apiKey: "" }],
      runs: 10,
      ask: async () => answer("Other Bakery"),
    });
    const mixedCmp = compareVisibility(mixed, cliOnly);
    expect(mixedCmp.changes.find((c) => c.scope === "overall")).toBeUndefined();
    expect(mixedCmp.changes.find((c) => c.scope === "codex" && c.metric === "mentionRate")).toMatchObject({ delta: 0, significant: false });
    expect(mixedCmp.gained).toEqual([]);
    expect(mixedCmp.lost).toEqual([]);
    expect(mixedCmp.warnings?.some((w) => w.includes("different channels"))).toBe(true);

    // Swapping per-question sample weights (20/1 vs 1/20) with identical outcomes per question must NOT report a fake drop
    let wq1 = 0, wq2 = 0;
    const weightedBefore = await runVisibility({
      config: cfg2,
      engines: [{ id: "openai", apiKey: "k" }],
      runs: 20,
      ask: async (_e, o) => {
        if (o.prompt === "q1") return answer("Café Example");
        wq2++;
        if (wq2 > 1) throw new EngineError("HTTP 500", false);
        return answer("Other Bakery");
      },
    });
    const weightedAfter = await runVisibility({
      config: cfg2,
      engines: [{ id: "openai", apiKey: "k" }],
      runs: 20,
      ask: async (_e, o) => {
        if (o.prompt === "q2") return answer("Other Bakery");
        wq1++;
        if (wq1 > 1) throw new EngineError("HTTP 500", false);
        return answer("Café Example");
      },
    });
    const weightCmp = compareVisibility(weightedBefore, weightedAfter);
    expect(weightCmp.changes).toEqual([]);
    expect(weightCmp.warnings?.some((w) => w.includes("sample weights"))).toBe(true);

    // Non-store rate-limit report note must not tell the user to resume the same --dir
    const noStoreRateLimited = await runVisibility({
      config: cfg2,
      engines: [{ id: "openai", apiKey: "k" }],
      concurrency: 1,
      ask: async (_e, o) => {
        if (o.prompt === "q2") throw new EngineError("HTTP 429: limit", true, { code: "rate_limit" });
        return answer("Café Example");
      },
    });
    const text = formatVisibilityText(noStoreRateLimited);
    expect(text).toContain("pass --dir to save progress");
    expect(text).not.toContain("resume the same --dir");
  });
});
