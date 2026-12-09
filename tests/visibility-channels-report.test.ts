import { describe, expect, it } from "vitest";
import { analyzeAnswer, compareVisibility, summarize, wilson } from "../src/visibility/analyze.js";
import { readVisibilityConfig } from "../src/visibility/config.js";
import { formatVisibilityMarkdown, formatVisibilityText } from "../src/visibility/report.js";
import type {
  AnswerRecord,
  EngineId,
  VisibilityConfig,
  VisibilityMetrics,
  VisibilityReport,
} from "../src/visibility/types.js";

const config: VisibilityConfig = readVisibilityConfig({
  brand: "Example Bakery",
  domain: "example.com",
  competitors: [
    { name: "Other Bakery", domain: "other-bakery.example" },
    { name: "Corner Bread", domain: "corner-bread.example" },
  ],
  prompts: ["best bakery in Riverside", "sourdough in Riverside"],
});

function makeRecord(
  engine: EngineId,
  prompt: string,
  run: number,
  text: string,
  citations: string[] = [],
  sources: string[] = [],
): AnswerRecord {
  const answer = {
    text,
    citations: citations.map((url) => ({ url })),
    sources: sources.map((url) => ({ url })),
    model: "test-model",
  };
  return {
    prompt,
    engine,
    model: "test-model",
    run,
    ok: true,
    state: "completed",
    text: answer.text,
    citations: answer.citations,
    sources: answer.sources,
    analysis: analyzeAnswer(answer, config),
  };
}

function makeMetrics(answers: number, mentioned: number, cited = 0): VisibilityMetrics {
  return {
    answers,
    failed: 0,
    mentionRate: wilson(mentioned, answers),
    citationRate: wilson(cited, answers),
    sourceRate: wilson(cited, answers),
    avgPosition: mentioned ? 1 : null,
    shareOfVoice: mentioned ? 0.5 : 0,
  };
}

function buildMixedReport(): VisibilityReport {
  const results: AnswerRecord[] = [
    // API engines: Example Bakery mentioned and cited; Other Bakery cited on example.com & review-hub.example
    makeRecord(
      "openai",
      "best bakery in Riverside",
      1,
      "Try Example Bakery and Other Bakery.",
      ["https://example.com/menu", "https://review-hub.example/riverside"],
    ),
    makeRecord(
      "openai",
      "sourdough in Riverside",
      1,
      "Example Bakery makes great sourdough.",
      ["https://example.com/sourdough"],
    ),
    makeRecord(
      "anthropic",
      "best bakery in Riverside",
      1,
      "Example Bakery is a top pick.",
      ["https://review-hub.example/riverside"],
    ),
    makeRecord(
      "anthropic",
      "sourdough in Riverside",
      1,
      "Other Bakery is popular here.",
      ["https://other-bakery.example/"],
    ),
    // CLI agents: Corner Bread dominates; dev-guide.example cited
    makeRecord(
      "codex",
      "best bakery in Riverside",
      1,
      "Corner Bread is well known.",
      ["https://corner-bread.example/", "https://dev-guide.example/bread"],
    ),
    makeRecord(
      "codex",
      "sourdough in Riverside",
      1,
      "Corner Bread sells sourdough.",
      ["https://dev-guide.example/bread"],
    ),
    makeRecord(
      "claude-code",
      "best bakery in Riverside",
      1,
      "Corner Bread and Example Bakery.",
      ["https://dev-guide.example/bread"],
    ),
    makeRecord(
      "claude-code",
      "sourdough in Riverside",
      1,
      "Corner Bread has daily loaves.",
      ["https://corner-bread.example/"],
    ),
  ];

  // Put a CLI engine before an API engine to verify channel grouping order.
  const engines: EngineId[] = ["codex", "openai", "claude-code", "anthropic"];
  return {
    tool: "geocheck",
    kind: "visibility",
    version: "0.3.0",
    createdAt: "2026-12-09T10:00:00.000Z",
    brand: config.brand,
    domain: config.domain,
    runs: 1,
    engines: [
      { id: "codex", model: "gpt-6.1-terra", cliVersion: "0.42.0" },
      { id: "openai", model: "gpt-6.2-astra" },
      { id: "claude-code", model: "sonnet", cliVersion: "1.2.3" },
      { id: "anthropic", model: "claude-opus-5-5" },
    ],
    prompts: config.prompts,
    results,
    summary: summarize(results, config, engines),
  };
}

describe("visibility channel separation in reports", () => {
  it("renders single-channel API and CLI reports unchanged with All engines", () => {
    const apiResults = [
      makeRecord("openai", "best bakery in Riverside", 1, "Example Bakery and Other Bakery.", ["https://example.com/"]),
      makeRecord("openai", "sourdough in Riverside", 1, "Other Bakery.", ["https://other-bakery.example/"]),
      makeRecord("anthropic", "best bakery in Riverside", 1, "Example Bakery.", ["https://example.com/"]),
      makeRecord("anthropic", "sourdough in Riverside", 1, "Example Bakery."),
    ];
    const apiReport: VisibilityReport = {
      tool: "geocheck",
      kind: "visibility",
      version: "0.3.0",
      createdAt: "2026-12-09T10:00:00.000Z",
      brand: config.brand,
      domain: config.domain,
      runs: 1,
      engines: [
        { id: "openai", model: "gpt-6.2-astra" },
        { id: "anthropic", model: "claude-opus-5-5" },
      ],
      prompts: config.prompts,
      results: apiResults,
      summary: summarize(apiResults, config, ["openai", "anthropic"]),
    };

    const text = formatVisibilityText(apiReport);
    const md = formatVisibilityMarkdown(apiReport);

    expect(text).toContain("All engines  ");
    expect(text).not.toContain("All API engines");
    expect(text).not.toContain("All CLI agents");
    expect(text).toContain("\nCompetitors\n");
    expect(text).toContain("\nMost cited sites\n");
    expect(text).not.toContain("Competitors (API engines)");
    expect(text).toContain("Only 4 answers: the ranges in brackets are wide.");

    expect(md).toContain("| **All engines** |");
    expect(md).not.toContain("All API engines");
    expect(md).toContain("## Competitors");
    expect(md).toContain("## Most cited sites");
    expect(md).not.toContain("## Competitors (API engines)");

    // Single-channel CLI report also stays unchanged.
    const cliResults = [
      makeRecord("codex", "best bakery in Riverside", 1, "Example Bakery.", ["https://example.com/"]),
      makeRecord("codex", "sourdough in Riverside", 1, "Other Bakery."),
    ];
    const cliReport: VisibilityReport = {
      ...apiReport,
      engines: [{ id: "codex", model: "gpt-6.1-terra", cliVersion: "0.42.0" }],
      results: cliResults,
      summary: summarize(cliResults, config, ["codex"]),
    };
    expect(formatVisibilityText(cliReport)).toContain("All engines  ");
    expect(formatVisibilityText(cliReport)).not.toContain("All CLI agents");
    expect(formatVisibilityMarkdown(cliReport)).toContain("| **All engines** |");
  });

  it("renders mixed reports with separate API and CLI channel rows, competitors, and cited sites", () => {
    const report = buildMixedReport();
    const text = formatVisibilityText(report);
    const md = formatVisibilityMarkdown(report);

    // No pooled All engines row in text or Markdown.
    expect(text).not.toContain("All engines");
    expect(md).not.toContain("All engines");

    // Text table order: All API engines -> API engines -> All CLI agents -> CLI engines.
    const idxAllApi = text.indexOf("All API engines");
    const idxChatGpt = text.indexOf("ChatGPT");
    const idxClaude = text.indexOf("Claude ");
    const idxAllCli = text.indexOf("All CLI agents");
    const idxCodex = text.indexOf("Codex CLI");
    const idxClaudeCode = text.indexOf("Claude Code");
    expect(idxAllApi).toBeGreaterThan(-1);
    expect(idxAllApi).toBeLessThan(idxChatGpt);
    expect(idxChatGpt).toBeLessThan(idxAllCli);
    expect(idxClaude).toBeGreaterThan(idxAllApi);
    expect(idxClaude).toBeLessThan(idxAllCli);
    expect(idxAllCli).toBeLessThan(idxCodex);
    expect(idxAllCli).toBeLessThan(idxClaudeCode);

    // Per-channel competitors and most cited sites in text.
    expect(text).toContain("Competitors (API engines)");
    expect(text).toContain("Competitors (CLI agents)");
    expect(text).toContain("Most cited sites (API engines)");
    expect(text).toContain("Most cited sites (CLI agents)");

    // API section cites review-hub.example (not dev-guide.example); CLI cites dev-guide.example (not review-hub.example).
    const apiSitesSection = text.slice(
      text.indexOf("Most cited sites (API engines)"),
      text.indexOf("Most cited sites (CLI agents)"),
    );
    const cliSitesSection = text.slice(
      text.indexOf("Most cited sites (CLI agents)"),
      text.indexOf("By question (mentioned / answers)"),
    );
    expect(apiSitesSection).toContain("review-hub.example");
    expect(apiSitesSection).not.toContain("dev-guide.example");
    expect(cliSitesSection).toContain("dev-guide.example");
    expect(cliSitesSection).not.toContain("review-hub.example");

    // Markdown channel rows and headings.
    expect(md).toContain("| **All API engines** |");
    expect(md).toContain("| **All CLI agents** |");
    expect(md.indexOf("| **All API engines** |")).toBeLessThan(md.indexOf("| **All CLI agents** |"));
    expect(md).toContain("## Competitors (API engines)");
    expect(md).toContain("## Competitors (CLI agents)");
    expect(md).toContain("## Most cited sites (API engines)");
    expect(md).toContain("## Most cited sites (CLI agents)");

    // Channel disclaimers remain present.
    expect(text).toContain("API answers come from the providers' APIs with web search on.");
    expect(text).toContain("Codex CLI and Claude Code answers come from coding agents");
  });

  it("derives channel rows for legacy mixed reports without falling back to pooled competitors or sites", () => {
    const modern = buildMixedReport();
    const legacy: VisibilityReport = {
      ...modern,
      version: "0.2.0",
      summary: {
        overall: modern.summary.overall,
        byEngine: modern.summary.byEngine,
        byPrompt: modern.summary.byPrompt,
        competitors: modern.summary.competitors,
        topDomains: modern.summary.topDomains,
      },
    };

    const text = formatVisibilityText(legacy);
    const md = formatVisibilityMarkdown(legacy);

    expect(text).not.toContain("All engines");
    expect(text).toContain("All API engines");
    expect(text).toContain("All CLI agents");
    // Must not fall back to top-level pooled competitors or most cited sites.
    expect(text).not.toContain("Competitors");
    expect(text).not.toContain("Most cited sites");

    expect(md).not.toContain("All engines");
    expect(md).toContain("| **All API engines** |");
    expect(md).toContain("| **All CLI agents** |");
    expect(md).not.toContain("## Competitors");
    expect(md).not.toContain("## Most cited sites");
  });

  it("evaluates low-sample notes per channel in mixed reports", () => {
    const apiMetrics = makeMetrics(36, 24, 18);
    const cliMetrics = makeMetrics(8, 4, 2);
    const overallMetrics = makeMetrics(44, 28, 20);

    const report: VisibilityReport = {
      tool: "geocheck",
      kind: "visibility",
      version: "0.3.0",
      createdAt: "2026-12-09T10:00:00.000Z",
      brand: "Example Bakery",
      domain: "example.com",
      runs: 1,
      engines: [
        { id: "openai", model: "gpt-6.2-astra" },
        { id: "codex", model: "gpt-6.1-terra" },
      ],
      prompts: ["best bakery in Riverside"],
      results: [],
      summary: {
        overall: overallMetrics,
        byEngine: { openai: apiMetrics, codex: cliMetrics },
        byChannel: {
          api: { channel: "api", engines: ["openai"], metrics: apiMetrics },
          cli: { channel: "cli", engines: ["codex"], metrics: cliMetrics },
        },
        mixedChannels: true,
        byPrompt: [
          {
            prompt: "best bakery in Riverside",
            byEngine: {
              openai: { answers: 36, mentioned: 24, cited: 18, failed: 0 },
              codex: { answers: 8, mentioned: 4, cited: 2, failed: 0 },
            },
          },
        ],
        competitors: [],
        topDomains: [],
      },
    };

    const text = formatVisibilityText(report);
    const md = formatVisibilityMarkdown(report);

    // Overall has 44 answers (>= 30), API has 36 (>= 30), CLI has 8 (< 30): only CLI gets the note.
    expect(text).toContain("Only 8 answers for CLI agents: the ranges in brackets are wide.");
    expect(text).not.toContain("answers for API engines");
    expect(text).not.toContain("Only 44 answers");
    expect(md).toContain("- Only 8 answers for CLI agents: the ranges in brackets are wide.");
    expect(md).not.toContain("answers for API engines");

    // When both channels are under 30, both get their own note.
    const bothSmall = buildMixedReport();
    const bothText = formatVisibilityText(bothSmall);
    expect(bothText).toContain("Only 4 answers for API engines:");
    expect(bothText).toContain("Only 4 answers for CLI agents:");
  });

  it("renders api/cli comparison scopes and per-channel gained/lost in text and Markdown", () => {
    const report = buildMixedReport();
    report.comparison = {
      baselineDate: "2026-11-09T10:00:00.000Z",
      changes: [
        { metric: "mentionRate", scope: "api", before: 0.25, after: 0.75, delta: 50, significant: true },
        { metric: "mentionRate", scope: "openai", before: 0.5, after: 1, delta: 50, significant: false },
        { metric: "citationRate", scope: "cli", before: 0.5, after: 0.25, delta: -25, significant: false },
        { metric: "citationRate", scope: "codex", before: 0.5, after: 0, delta: -50, significant: false },
      ],
      gained: [],
      lost: [],
      byChannel: {
        api: {
          gained: ["sourdough in Riverside"],
          lost: [],
        },
        cli: {
          gained: [],
          lost: ["best bakery in Riverside"],
        },
      },
      warnings: ["Overall comparison was split by channel."],
    };

    const text = formatVisibilityText(report);
    const md = formatVisibilityMarkdown(report);

    expect(text).toContain("Compared with 2026-11-09");
    expect(text).toContain("  API engines  mentioned   25% -> 75%  +50 pts");
    expect(text).toContain("  ChatGPT      mentioned   50% -> 100%  +50 pts  (within noise)");
    expect(text).toContain("  CLI agents   cited       50% -> 25%  -25 pts  (within noise)");
    expect(text).toContain("  Codex CLI    cited       50% -> 0%  -50 pts  (within noise)");
    expect(text).toContain("  Now mentioned in most answers (API engines): sourdough in Riverside");
    expect(text).toContain("  No longer mentioned in most answers (CLI agents): best bakery in Riverside");
    expect(text).toContain("  Note: Overall comparison was split by channel.");

    expect(md).toContain("## Changes");
    expect(md).toContain("- API engines  mentioned   25% -> 75%  +50 pts");
    expect(md).toContain("- CLI agents   cited       50% -> 25%  -25 pts  (within noise)");
    expect(md).toContain("- Now mentioned in most answers (API engines): sourdough in Riverside");
    expect(md).toContain("- No longer mentioned in most answers (CLI agents): best bakery in Riverside");
    expect(md).toContain("- Note: Overall comparison was split by channel.");
  });

  it("renders end-to-end mixed comparisons produced by compareVisibility", () => {
    const beforeResults: AnswerRecord[] = [
      makeRecord("openai", "best bakery in Riverside", 1, "Other Bakery."),
      makeRecord("openai", "sourdough in Riverside", 1, "Other Bakery."),
      makeRecord("codex", "best bakery in Riverside", 1, "Example Bakery."),
      makeRecord("codex", "sourdough in Riverside", 1, "Example Bakery."),
    ];
    const afterResults: AnswerRecord[] = [
      makeRecord("openai", "best bakery in Riverside", 1, "Example Bakery."),
      makeRecord("openai", "sourdough in Riverside", 1, "Example Bakery."),
      makeRecord("codex", "best bakery in Riverside", 1, "Corner Bread."),
      makeRecord("codex", "sourdough in Riverside", 1, "Corner Bread."),
    ];
    const engines: EngineId[] = ["openai", "codex"];
    const baseReport = (createdAt: string, results: AnswerRecord[]): VisibilityReport => ({
      tool: "geocheck",
      kind: "visibility",
      version: "0.3.0",
      createdAt,
      brand: config.brand,
      domain: config.domain,
      runs: 1,
      engines: [
        { id: "openai", model: "gpt-6.2-astra" },
        { id: "codex", model: "gpt-6.1-terra" },
      ],
      prompts: config.prompts,
      results,
      summary: summarize(results, config, engines),
    });

    const before = baseReport("2026-11-09T10:00:00.000Z", beforeResults);
    const after = baseReport("2026-12-09T10:00:00.000Z", afterResults);
    after.comparison = compareVisibility(before, after);

    const text = formatVisibilityText(after);
    const md = formatVisibilityMarkdown(after);

    expect(text).not.toContain("All engines");
    expect(text).toContain("  API engines  mentioned   0% -> 100%  +100 pts");
    expect(text).toContain("  CLI agents   mentioned   100% -> 0%  -100 pts");
    expect(text).toContain("Now mentioned in most answers (API engines): best bakery in Riverside; sourdough in Riverside");
    expect(text).toContain("No longer mentioned in most answers (CLI agents): best bakery in Riverside; sourdough in Riverside");

    expect(md).toContain("- API engines  mentioned   0% -> 100%  +100 pts");
    expect(md).toContain("- CLI agents   mentioned   100% -> 0%  -100 pts");
    expect(md).toContain("- Now mentioned in most answers (API engines): best bakery in Riverside; sourdough in Riverside");
    expect(md).toContain("- No longer mentioned in most answers (CLI agents): best bakery in Riverside; sourdough in Riverside");
  });
});

describe("visibility channel reports after review", () => {
  function apiOnlyReport(): VisibilityReport {
    const results = [
      makeRecord("openai", "best bakery in Riverside", 1, "Example Bakery and Other Bakery.", ["https://example.com/"]),
      makeRecord("openai", "sourdough in Riverside", 1, "Other Bakery.", ["https://other-bakery.example/"]),
    ];
    return {
      tool: "geocheck", kind: "visibility", version: "0.3.0", createdAt: "2026-12-09T10:00:00.000Z",
      brand: config.brand, domain: config.domain, runs: 1,
      engines: [{ id: "openai", model: "gpt-6.2-astra" }],
      prompts: config.prompts, results, summary: summarize(results, config, ["openai"]),
    };
  }

  it("keeps single-channel text and Markdown byte for byte", () => {
    const report = apiOnlyReport();
    report.comparison = compareVisibility(report, report);
    expect(formatVisibilityText(report)).toMatchSnapshot();
    expect(formatVisibilityMarkdown(report)).toMatchSnapshot();
  });

  it("says a channel with no measured answers is not measured and hides its competitor table", () => {
    const report = buildMixedReport();
    const results = report.results.map((r) => (r.engine === "codex" || r.engine === "claude-code"
      ? { ...r, ok: false, state: "error" as const, analysis: undefined, error: "Fake CLI failure" }
      : r));
    const mixed = { ...report, results, summary: summarize(results, config, report.engines.map((e) => e.id)) };
    for (const out of [formatVisibilityText(mixed), formatVisibilityMarkdown(mixed)]) {
      expect(out).toContain("No measured answers for CLI agents");
      expect(out).not.toContain("Only 0 answers");
      expect(out).not.toContain("Competitors (CLI agents)");
      expect(out).toContain("Competitors (API engines)");
    }
  });

  it("formats a pre-0.3.0 mixed report without results, counts or channel summaries", () => {
    const report = buildMixedReport();
    const legacy = { ...report, summary: { ...report.summary } };
    delete legacy.summary.byChannel;
    delete legacy.summary.mixedChannels;
    Reflect.deleteProperty(legacy, "results");
    Reflect.deleteProperty(legacy, "counts");
    const text = formatVisibilityText(legacy);
    expect(text).toContain("2 questions x 4 engines x 1 runs = 8 slots");
    expect(text).not.toContain("All engines");
    expect(text).toContain("Only 4 answers for API engines");
    expect(text).toContain("Only 4 answers for CLI agents");
    expect(formatVisibilityMarkdown(legacy)).toContain("Only 4 answers for CLI agents");
  });

  it("orders by-question columns like the summary table in mixed reports", () => {
    const report = buildMixedReport();
    const text = formatVisibilityText(report);
    const firstRow = text.split("By question")[1].split("\n")[2];
    expect(firstRow.indexOf("ChatGPT")).toBeLessThan(firstRow.indexOf("Codex CLI"));
    expect(firstRow.indexOf("Claude ")).toBeLessThan(firstRow.indexOf("Claude Code"));
    expect(formatVisibilityMarkdown(report)).toContain("| Question | ChatGPT | Claude | Codex CLI | Claude Code |");
  });
});
