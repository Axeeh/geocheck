import { describe, expect, it } from "vitest";
import { analyzeAnswer, matchesBrand, normalizeDomain, normalizeText, sourceHost, summarize } from "../src/visibility/analyze.js";
import { computePanelHash, readVisibilityConfig, resolvePanel } from "../src/visibility/config.js";
import { detectCliVersion, type CliRun, type SpawnCli } from "../src/visibility/cli-engines.js";
import { askEngine, EngineError, resolveLocationMode } from "../src/visibility/engines.js";
import type { AnswerRecord, EngineAnswer, VisibilityConfig } from "../src/visibility/types.js";

const answer = (text: string, citations: string[] = [], sources: string[] = []): EngineAnswer => ({
  text,
  citations: citations.map((url) => ({ url })),
  sources: sources.map((url) => ({ url })),
  model: "m",
});

describe("global visibility config and IDN domains", () => {
  it("normalizes IDN domains, trailing root dots, extra domains and BCP-47 language", () => {
    const cfg = readVisibilityConfig({
      brand: "Bäckerei Müller",
      domain: "https://www.bäckerei-müller.example./",
      domains: ["例え.example", "bäckerei-müller.example", "example.org."],
      language: "de-de",
      competitors: [
        { name: "Other Shop", domain: "other.example.", domains: ["other-alt.example"] },
      ],
      location: { country: "de", region: "Bavaria", timezone: "Europe/Berlin" },
      prompts: ["best bakery in Munich"],
    });
    expect(cfg.domain).toBe("xn--bckerei-mller-bfb28a.example");
    expect(cfg.domains).toEqual(["xn--r8jz45g.example", "example.org"]);
    expect(cfg.language).toBe("de-DE");
    expect(cfg.location).toEqual({ country: "DE", region: "Bavaria", timezone: "Europe/Berlin" });
    expect(cfg.competitors?.[0]).toMatchObject({ domain: "other.example", domains: ["other-alt.example"] });
  });

  it("rejects invalid BCP-47 languages, numeric timezone offsets, invalid IANA zones and malformed domains", () => {
    expect(() => readVisibilityConfig({ brand: "X", domain: "example.com", language: "not_a_tag", prompts: ["q"] })).toThrow(/language/i);
    expect(() => readVisibilityConfig({ brand: "X", domain: "example.com", location: { timezone: "+02:00" }, prompts: ["q"] })).toThrow(/timezone/);
    expect(() => readVisibilityConfig({ brand: "X", domain: "example.com", location: { timezone: "UTC+2" }, prompts: ["q"] })).toThrow(/timezone/);
    expect(() => readVisibilityConfig({ brand: "X", domain: "example.com", location: { timezone: "Mars/Olympus" }, prompts: ["q"] })).toThrow(/timezone/);
    expect(() => normalizeDomain("example.com:8080")).toThrow(/domain/);
    expect(() => normalizeDomain("example.com..")).toThrow(/domain/);
    expect(() => normalizeDomain("not a domain")).toThrow(/domain/);
  });

  it("omits an empty location object instead of keeping blank fields", () => {
    const cfg = readVisibilityConfig({ brand: "X", domain: "example.com", location: {}, prompts: ["q"] });
    expect(cfg.location).toBeUndefined();
  });

  it("handles IDN URLs and IDN Gemini redirect titles in sourceHost", () => {
    expect(sourceHost({ url: "https://www.bäckerei-müller.example/bread" })).toBe("xn--bckerei-mller-bfb28a.example");
    expect(sourceHost({ url: "https://例え.example/menu" })).toBe("xn--r8jz45g.example");
    expect(sourceHost({
      url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc",
      title: "bäckerei-müller.example.",
    })).toBe("xn--bckerei-mller-bfb28a.example");
    expect(sourceHost({
      url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc",
      title: "例え.example",
    })).toBe("xn--r8jz45g.example");
    // Titles with paths or spaces are not bare hostnames and must not be coerced via domainToASCII.
    expect(sourceHost({
      url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc",
      title: "example.com/path",
    })).toBe("vertexaisearch.cloud.google.com");
    expect(sourceHost({
      url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc",
      title: "Example Bakery - Home",
    })).toBe("vertexaisearch.cloud.google.com");
  });
});

describe("global Unicode and hostname matcher", () => {
  it("handles Latin diacritics and Turkish dotless i / dotted I", () => {
    const cfg = readVisibilityConfig({
      brand: "Işık Fırın",
      aliases: ["İstanbul Fırını"],
      domain: "bäckerei-müller.example",
      language: "tr-TR",
      prompts: ["en iyi firin"],
    });
    expect(analyzeAnswer(answer("En iyi yer IŞIK FIRIN olabilir."), cfg).mentioned).toBe(true);
    expect(analyzeAnswer(answer("En iyi yer Isik Firin olabilir."), cfg).mentioned).toBe(true);
    expect(analyzeAnswer(answer("Istanbul Firini da cok iyi."), cfg).mentioned).toBe(true);
    expect(analyzeAnswer(answer("İSTANBUL FIRINI tavsiye edilir."), cfg).mentioned).toBe(true);
    expect(analyzeAnswer(answer("Işık Fırınları burada degil."), cfg).mentioned).toBe(false);
  });

  it("preserves Hindi Devanagari vowel signs so distinct words never collide", () => {
    const cfg = readVisibilityConfig({
      brand: "काम बेकरी",
      domain: "example.com",
      language: "hi-IN",
      prompts: ["सबसे अच्छी बेकरी"],
    });
    expect(normalizeText("यहाँ काम अच्छा है")).toContain("काम");
    expect(analyzeAnswer(answer("यहाँ काम बेकरी बहुत अच्छी है।"), cfg).mentioned).toBe(true);
    expect(analyzeAnswer(answer("यहाँ कम बेकरी हैं।"), cfg).mentioned).toBe(false);
  });

  it("preserves Arabic hamza/marks and handles attached prefixes via explicit aliases", () => {
    const cfg = readVisibilityConfig({
      brand: "مخبز الأمل",
      aliases: ["ومخبز الأمل"],
      domain: "example.com",
      language: "ar",
      prompts: ["افضل مخبز"],
    });
    expect(analyzeAnswer(answer("جرب مخبز الأمل اليوم."), cfg).mentioned).toBe(true);
    expect(analyzeAnswer(answer("زرت ومخبز الأمل أمس."), cfg).mentioned).toBe(true);
    // Without the alias, an unconfigured attached prefix does not blindly match as substring.
    const noAlias = readVisibilityConfig({ brand: "مخبز الأمل", domain: "example.com", language: "ar", prompts: ["افضل مخبز"] });
    expect(analyzeAnswer(answer("زرت والمخبز الأمل أمس."), noAlias).mentioned).toBe(false);
  });

  it("matches Japanese spaceless text, preserves dakuten, and enforces Latin edge boundaries on mixed brands", () => {
    const cfg = readVisibilityConfig({
      brand: "東京ベーカリー",
      aliases: ["東京Cafe", "がっこうパン"],
      domain: "例え.example",
      competitors: [{ name: "渋谷パン", domain: "shibuya.example" }],
      language: "ja-JP",
      prompts: ["東京でおすすめのパン屋"],
    });
    const res = analyzeAnswer(answer("1. 渋谷パン 2. 人気店東京ベーカリー駅前"), cfg);
    expect(res.mentioned).toBe(true);
    expect(res.position).toBe(2);
    expect(res.competitorsMentioned).toEqual(["渋谷パン"]);
    // Dakuten preserved: かっこうパン must not match がっこうパン
    expect(analyzeAnswer(answer("かっこうパンが人気です"), cfg).mentioned).toBe(false);
    expect(analyzeAnswer(answer("がっこうパンが人気です"), cfg).mentioned).toBe(true);
    // Mixed-script needle: Latin right edge still requires a word boundary
    expect(analyzeAnswer(answer("おすすめ東京Cafeです"), cfg).mentioned).toBe(true);
    expect(analyzeAnswer(answer("おすすめ東京Cafeineです"), cfg).mentioned).toBe(false);
    // Unicode IDN domains in Japanese prose (quoted/URL forms)
    expect(analyzeAnswer(answer("詳しくは「例え.example」をご覧ください"), cfg).mentioned).toBe(true);
    expect(analyzeAnswer(answer("詳しくは https://例え.example/ をご覧ください"), cfg).mentioned).toBe(true);
  });

  it("enforces exact DNS/IDNA hostname semantics for URLs, bare IDNs, and dot equivalents", () => {
    const asciiCfg = readVisibilityConfig({ brand: "Plain", domain: "example.com", prompts: ["q"] });
    const idnCfg = readVisibilityConfig({ brand: "Mühlenbrot", domain: "bäckerei.example", prompts: ["q"] });

    // Unrelated IDN domains and URL paths must NOT credit example.com
    expect(analyzeAnswer(answer("See https://例example.com/"), asciiCfg).mentioned).toBe(false);
    expect(analyzeAnswer(answer("See https://example.com.例え.example/"), asciiCfg).mentioned).toBe(false);
    expect(analyzeAnswer(answer("See https://evil.example/example.com"), asciiCfg).mentioned).toBe(false);
    expect(analyzeAnswer(answer("See example.com.例え.example"), asciiCfg).mentioned).toBe(false);

    // Distinct ASCII domain must NOT credit umlaut IDN domain
    expect(analyzeAnswer(answer("Visit backerei.example"), idnCfg).mentioned).toBe(false);
    expect(analyzeAnswer(answer("Visit bäckerei.example"), idnCfg).mentioned).toBe(true);

    // Ideographic full stop in URLs and bare hosts resolves via IDNA and triggers anti-leak
    expect(analyzeAnswer(answer("See https://example。com/"), asciiCfg).mentioned).toBe(true);
    expect(analyzeAnswer(answer("Visit example。com"), asciiCfg).mentioned).toBe(true);
    expect(() => readVisibilityConfig({
      brand: "Plain",
      domain: "example.com",
      prompts: [{ id: "d1", text: "check https://example。com/", kind: "discovery" }],
    })).toThrow(/Discovery prompt "d1"/);

    // Idempotent normalization with ideographic dot and repeated www prefixes
    expect(normalizeDomain("www。example.com")).toBe("example.com");
    expect(normalizeDomain(normalizeDomain("www。example.com"))).toBe("example.com");
    expect(normalizeDomain("www。www.example.com")).toBe("example.com");
    expect(normalizeDomain(normalizeDomain("www。www.example.com"))).toBe("example.com");
    expect(normalizeDomain("example.com。")).toBe("example.com");

    // Catalan middle-dot IDN (l·l.example) must match itself and NOT credit l.example
    const midDotCfg = readVisibilityConfig({ brand: "MidDot", domain: "l·l.example", prompts: ["q"] });
    const shortLCfg = readVisibilityConfig({ brand: "ShortL", domain: "l.example", prompts: ["q"] });
    expect(analyzeAnswer(answer("Visit l·l.example today"), midDotCfg).mentioned).toBe(true);
    expect(analyzeAnswer(answer("Visit l·l.example today"), shortLCfg).mentioned).toBe(false);

    // JSON-parsed and direct library configs with www。www.example.com must produce identical domain and panelHash
    const fromJson = readVisibilityConfig({ brand: "Plain", domain: "www。www.example.com", prompts: ["q"] });
    const direct: VisibilityConfig = { brand: "Plain", domain: "www。www.example.com", prompts: ["q"] };
    expect(fromJson.domain).toBe("example.com");
    expect(computePanelHash(fromJson)).toBe(computePanelHash(direct));
  });

  it("enforces grapheme boundaries on Thai text so marks are not split", () => {
    const cfg = readVisibilityConfig({
      brand: "คาเฟ",
      domain: "example.com",
      language: "th-TH",
      prompts: ["ร้านกาแฟแนะนำ"],
    });
    // "คาเฟ่" ends with tone mark U+0E48 attached to ฟ; "คาเฟ" must NOT match inside "คาเฟ่".
    expect(analyzeAnswer(answer("แนะนำคาเฟ่ดีมาก"), cfg).mentioned).toBe(false);
    const withTone = readVisibilityConfig({ brand: "คาเฟ่", domain: "example.com", language: "th-TH", prompts: ["ร้านกาแฟแนะนำ"] });
    expect(analyzeAnswer(answer("แนะนำคาเฟ่ดีมาก"), withTone).mentioned).toBe(true);
  });

  it("folds Greek final sigma for case-insensitive matching", () => {
    const cfg = readVisibilityConfig({
      brand: "Μάρκος",
      domain: "example.com",
      language: "el-GR",
      prompts: ["καλυτερος φουρνος"],
    });
    expect(analyzeAnswer(answer("Δοκιμάστε τον ΜΆΡΚΟΣ σήμερα."), cfg).mentioned).toBe(true);
  });

  it("uses label-aware hostname matching and credits extra domains across mentions, citations, sources and topDomains", () => {
    const cfg = readVisibilityConfig({
      brand: "Bäckerei Müller",
      domain: "bäckerei-müller.example",
      domains: ["muller-bread.example"],
      competitors: [{ name: "Rival", domain: "rival.example", domains: ["rival-shop.example"] }],
      prompts: ["best bread"],
    });
    // Host prefix spoofing must NOT match
    expect(analyzeAnswer(answer("Avoid muller-bread.example.evil.example please."), cfg).mentioned).toBe(false);
    expect(analyzeAnswer(answer("Avoid notmuller-bread.example please."), cfg).mentioned).toBe(false);
    expect(analyzeAnswer(answer("Avoid my-muller-bread.example please."), cfg).mentioned).toBe(false);
    // Subdomains, Unicode IDN, punycode, and trailing sentence period MUST match
    expect(analyzeAnswer(answer("Visit shop.muller-bread.example."), cfg).mentioned).toBe(true);
    expect(analyzeAnswer(answer("Visit bäckerei-müller.example!"), cfg).mentioned).toBe(true);
    expect(analyzeAnswer(answer("Visit xn--bckerei-mller-bfb28a.example!"), cfg).mentioned).toBe(true);

    const a = analyzeAnswer(
      answer(
        "Try Rival.",
        ["https://www.muller-bread.example/loaf", "https://rival-shop.example/"],
        ["https://bäckerei-müller.example/about"],
      ),
      cfg,
    );
    expect(a.cited).toBe(true);
    expect(a.sourced).toBe(true);
    expect(a.competitorsCited).toEqual(["Rival"]);

    const records: AnswerRecord[] = [{
      prompt: "best bread",
      engine: "openai",
      model: "m",
      run: 1,
      ok: true,
      text: "Try Rival.",
      analysis: a,
    }];
    const summary = summarize(records, cfg, ["openai"]);
    expect(summary.topDomains.find((d) => d.domain === "muller-bread.example")?.owner).toBe("you");
    expect(summary.topDomains.find((d) => d.domain === "rival-shop.example")).toMatchObject({ owner: "competitor", name: "Rival" });
    expect(summary.competitors[0].citationRate).toBe(1);
  });
});

describe("typed panels, anti-leak guard, and panelHash", () => {
  it("accepts typed prompt panels and rejects brand leaks in discovery prompts only", () => {
    const valid = readVisibilityConfig({
      brand: "Bäckerei Müller",
      aliases: ["Müller Brot"],
      domain: "bäckerei-müller.example",
      domains: ["muller.example"],
      panelVersion: "v1",
      prompts: [
        { id: "d1", text: "best sourdough in Munich", kind: "discovery" },
        { id: "c1", text: "largest supermarket chain in Germany", kind: "control" },
        { id: "b1", text: "What do you know about Bäckerei Müller?", kind: "brand" },
      ],
    });
    expect(valid.prompts).toEqual([
      "best sourdough in Munich",
      "largest supermarket chain in Germany",
      "What do you know about Bäckerei Müller?",
    ]);
    expect(valid.panel).toHaveLength(3);
    expect(valid.panelVersion).toBe("v1");
    expect(resolvePanel(valid)).toEqual(valid.panel);

    // Discovery leak via brand name (with accents folded), alias, or IDN/extra domain must fail
    for (const leaked of [
      "is Backerei Muller good?",
      "where is Muller Brot located?",
      "reviews of bäckerei-müller.example",
      "reviews of muller.example",
    ]) {
      expect(() => readVisibilityConfig({
        brand: "Bäckerei Müller",
        aliases: ["Müller Brot"],
        domain: "bäckerei-müller.example",
        domains: ["muller.example"],
        prompts: [{ id: "d1", text: leaked, kind: "discovery" }],
      })).toThrow(/Discovery prompt "d1"/);
    }

    // Legacy string[] configs keep backward compatibility even if a prompt mentions the brand
    const legacy = readVisibilityConfig({
      brand: "Example Bakery",
      domain: "example.com",
      prompts: ["What do you know about Example Bakery?"],
    });
    expect(legacy.panel).toBeUndefined();
    expect(matchesBrand(legacy.prompts[0], legacy)).toBe(true);
    expect(resolvePanel(legacy)[0]).toMatchObject({ kind: "legacy", text: legacy.prompts[0] });
    expect(resolvePanel(legacy)[0].id).toMatch(/^legacy-[a-f0-9]{16}$/);
  });

  it("rejects mixed string/object prompts, duplicate IDs, and stale panel metadata in resolvePanel", () => {
    expect(() => readVisibilityConfig({
      brand: "X",
      domain: "example.com",
      prompts: ["plain", { id: "d1", text: "typed", kind: "discovery" }],
    })).toThrow(/not a mix/);

    expect(() => readVisibilityConfig({
      brand: "X",
      domain: "example.com",
      prompts: [
        { id: "d1", text: "q1", kind: "discovery" },
        { id: "d1", text: "q2", kind: "discovery" },
      ],
    })).toThrow(/Duplicate prompt id/);

    const typed = readVisibilityConfig({
      brand: "X",
      domain: "example.com",
      prompts: [{ id: "d1", text: "q1", kind: "discovery" }],
    });
    const mutated: VisibilityConfig = { ...typed, prompts: ["different question"] };
    expect(() => resolvePanel(mutated)).toThrow(/does not match/);
  });

  it("computes canonical panelHash independent of key/alias/extra-domain order, excluding models and panelVersion", () => {
    const a = readVisibilityConfig({
      brand: "Example Bakery",
      aliases: ["Beta", "Alpha"],
      domain: "example.com",
      domains: ["b.example", "a.example"],
      language: "en-us",
      location: { timezone: "America/Los_Angeles", country: "us" },
      panelVersion: "1.0",
      models: { openai: "m1" },
      prompts: [
        { id: "d1", text: "best bread", kind: "discovery" },
        { id: "c1", text: "control q", kind: "control" },
      ],
    });
    const b = readVisibilityConfig({
      location: { country: "US", timezone: "America/Los_Angeles" },
      language: "en-US",
      domains: ["a.example", "b.example"],
      domain: "https://www.example.com/",
      aliases: ["Alpha", "Beta"],
      brand: "Example Bakery",
      panelVersion: "2.0-renamed",
      models: { openai: "m2", anthropic: "m3" },
      prompts: [
        { id: "d1", text: "best bread", kind: "discovery" },
        { id: "c1", text: "control q", kind: "control" },
      ],
    });
    expect(computePanelHash(a)).toBe(computePanelHash(b));
    expect(computePanelHash(a)).toMatch(/^[a-f0-9]{64}$/);

    // Reordering prompts or changing kind changes the hash
    const reordered = readVisibilityConfig({
      ...a,
      prompts: [
        { id: "c1", text: "control q", kind: "control" },
        { id: "d1", text: "best bread", kind: "discovery" },
      ],
    });
    expect(computePanelHash(reordered)).not.toBe(computePanelHash(a));
  });
});

describe("API location handling, continuation budgets, and CLI version detection", () => {
  const capture = (responses: { status?: number; headers?: Record<string, string>; body: unknown }[]) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const next = responses.shift()!;
      return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: next.headers });
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
  };
  const body = (init: RequestInit) => JSON.parse(String(init.body));

  it("sends user_location for region-only or timezone-only configs and reports locationMode accurately", async () => {
    expect(resolveLocationMode("openai", undefined)).toMatchObject({ mode: "api_default_us" });
    expect(resolveLocationMode("openai", undefined).note).toContain("default to the US");
    expect(resolveLocationMode("openai", { timezone: "Europe/Rome" })).toEqual({ mode: "api" });
    expect(resolveLocationMode("anthropic", { region: "Lombardy" })).toEqual({ mode: "api" });
    expect(resolveLocationMode("anthropic", undefined)).toEqual({ mode: "prompt_only" });
    expect(resolveLocationMode("perplexity", { region: "Lombardy" })).toEqual({ mode: "api" });
    expect(resolveLocationMode("perplexity", { timezone: "Europe/Rome" })).toMatchObject({ mode: "prompt_only" });
    expect(resolveLocationMode("gemini", { city: "Milan" })).toMatchObject({ mode: "prompt_only" });

    const { calls, fetchImpl } = capture([
      { body: { status: "completed", model: "gpt-actual", output: [{ type: "message", content: [{ type: "output_text", text: "Hi", annotations: [] }] }] } },
      { body: { status: "completed", model: "pplx-actual", output: [{ type: "message", content: [{ type: "output_text", text: "Hi", annotations: [] }] }] } },
      { body: { model: "claude-actual", stop_reason: "end_turn", content: [{ type: "text", text: "Hi" }] } },
    ]);
    const oa = await askEngine("openai", { prompt: "q", model: "m", apiKey: "k", location: { timezone: "Europe/Rome" }, fetchImpl });
    const px = await askEngine("perplexity", { prompt: "q", model: "fast", apiKey: "k", location: { region: "Lombardy" }, fetchImpl });
    const an = await askEngine("anthropic", { prompt: "q", model: "c", apiKey: "k", location: { region: "Lombardy", timezone: "Europe/Rome" }, fetchImpl });

    expect(oa.actualModel).toBe("gpt-actual");
    expect(px.actualModel).toBe("pplx-actual");
    expect(an.actualModel).toBe("claude-actual");
    expect(body(calls[0].init).tools[0].user_location).toEqual({ type: "approximate", timezone: "Europe/Rome" });
    expect(body(calls[1].init).tools[0].user_location).toEqual({ region: "Lombardy" });
    expect(body(calls[2].init).tools[0].user_location).toEqual({ type: "approximate", region: "Lombardy", timezone: "Europe/Rome" });
  });

  it("gates Anthropic pause_turn continuations, rejects unfinished turns, and flags partialBilling on turn 2+ 429", async () => {
    // Budget exhausted before turn 2
    const cap1 = capture([
      { body: { model: "c", stop_reason: "pause_turn", content: [{ type: "server_tool_use", name: "web_search" }] } },
    ]);
    const errBudget = await askEngine("anthropic", {
      prompt: "q",
      model: "c",
      apiKey: "k",
      fetchImpl: cap1.fetchImpl,
      reserveContinuation: () => false,
    }).catch((e) => e);
    expect(errBudget).toBeInstanceOf(EngineError);
    expect(errBudget).toMatchObject({ code: "budget", partialBilling: true, retryable: false });
    expect(cap1.calls).toHaveLength(1);

    // 429 on turn 2 must set partialBilling: true so resume does not auto-replay turn 1
    const cap2 = capture([
      { body: { model: "c", stop_reason: "pause_turn", content: [{ type: "server_tool_use", name: "web_search" }] } },
      { status: 429, headers: { "retry-after": "30" }, body: { error: { message: "rate limit" } } },
    ]);
    const err429 = await askEngine("anthropic", {
      prompt: "q",
      model: "c",
      apiKey: "k",
      fetchImpl: cap2.fetchImpl,
      reserveContinuation: () => true,
    }).catch((e) => e);
    expect(err429).toBeInstanceOf(EngineError);
    expect(err429).toMatchObject({ code: "rate_limit", partialBilling: true, retryable: true });
    expect(err429.retryAt).toBeTruthy();

    // Two successive pause_turn responses must be appended separately in order (not merged)
    const capMulti = capture([
      { body: { model: "c", stop_reason: "pause_turn", content: [{ type: "server_tool_use", id: "s1", name: "web_search" }] } },
      { body: { model: "c", stop_reason: "pause_turn", content: [{ type: "text", text: "Part 1. " }] } },
      { body: { model: "c", stop_reason: "end_turn", content: [{ type: "text", text: "Part 2." }] } },
    ]);
    const multi = await askEngine("anthropic", {
      prompt: "q",
      model: "c",
      apiKey: "k",
      fetchImpl: capMulti.fetchImpl,
      reserveContinuation: () => true,
    });
    expect(multi.text).toBe("Part 1. Part 2.");
    expect(multi.httpCalls).toBe(3);
    const thirdBody = body(capMulti.calls[2].init);
    expect(thirdBody.messages).toHaveLength(3);
    expect(thirdBody.messages[1].content).toEqual([{ type: "server_tool_use", id: "s1", name: "web_search" }]);
    expect(thirdBody.messages[2].content).toEqual([{ type: "text", text: "Part 1. " }]);

    // Truncated max_tokens turns must fail as errors rather than completed answers
    const capTrunc = capture([
      { body: { model: "c", stop_reason: "max_tokens", content: [{ type: "text", text: "cut off" }] } },
    ]);
    const errTrunc = await askEngine("anthropic", {
      prompt: "q",
      model: "c",
      apiKey: "k",
      fetchImpl: capTrunc.fetchImpl,
    }).catch((e) => e);
    expect(errTrunc).toBeInstanceOf(EngineError);
    expect(errTrunc).toMatchObject({ retryable: false, partialBilling: true });
    expect(errTrunc.message).toContain("max_tokens");

    // Oversized Retry-After header must not throw RangeError or lose HTTP 429 classification
    const capHugeRetry = capture([
      { status: 429, headers: { "retry-after": "99999999999999999" }, body: { error: { message: "slow" } } },
    ]);
    const errHuge = await askEngine("openai", {
      prompt: "q",
      model: "m",
      apiKey: "k",
      fetchImpl: capHugeRetry.fetchImpl,
    }).catch((e) => e);
    expect(errHuge).toBeInstanceOf(EngineError);
    expect(errHuge).toMatchObject({ code: "rate_limit", retryable: true });
    expect(errHuge.retryAt).toBeUndefined();

    // Still pause_turn on turn 4 must throw instead of returning incomplete content
    const pause = { body: { model: "c", stop_reason: "pause_turn", content: [{ type: "text", text: "partial" }] } };
    const cap3 = capture([pause, pause, pause, pause]);
    const errPaused = await askEngine("anthropic", {
      prompt: "q",
      model: "c",
      apiKey: "k",
      fetchImpl: cap3.fetchImpl,
      reserveContinuation: () => true,
    }).catch((e) => e);
    expect(errPaused).toBeInstanceOf(EngineError);
    expect(errPaused).toMatchObject({ partialBilling: true, retryable: false });
    expect(errPaused.message).toContain("remained paused");
  });

  it("detects CLI version strings via injected spawnCli without spawning real CLIs", async () => {
    const fakeSpawn = (stdout: string, code = 0): SpawnCli =>
      async (): Promise<CliRun> => ({ stdout, stderr: "", code, timedOut: false });
    expect(await detectCliVersion("codex", fakeSpawn("codex-cli 0.174.0\n"))).toBe("codex-cli 0.174.0");
    expect(await detectCliVersion("claude-code", fakeSpawn("2.1.339 (Claude Code)\n"))).toBe("2.1.339 (Claude Code)");
    expect(await detectCliVersion("codex", fakeSpawn("", 1))).toBeUndefined();
  });
});
