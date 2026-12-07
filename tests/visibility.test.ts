import { describe, expect, it } from "vitest";
import { analyzeAnswer, compareVisibility, normalizeText, sourceHost, wilson } from "../src/visibility/analyze.js";
import { readVisibilityConfig } from "../src/visibility/config.js";
import { askEngine, EngineError, parseAnthropic, parseGemini, parseResponsesOutput } from "../src/visibility/engines.js";
import { NothingMeasuredError, runVisibility } from "../src/visibility/run.js";
import { formatVisibilityMarkdown, formatVisibilityText } from "../src/visibility/report.js";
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
});
