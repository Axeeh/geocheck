import { describe, expect, it } from "vitest";
import { formatVisibilityMarkdown, formatVisibilityText, summarize, wilson } from "../src/index.js";
import type { AnswerRecord, EngineId, VisibilityReport } from "../src/index.js";

const config = { brand: "Example Bakery", domain: "example.com", prompts: ["パン", "Pain", "خبز", "Bread"] };

function answer(prompt: string, mentioned: boolean, run = 1, engine: EngineId = "openai"): AnswerRecord {
  return {
    prompt, run, engine, model: "example", ok: true,
    analysis: {
      mentioned, cited: !mentioned, sourced: true, position: mentioned ? 1 : null,
      competitorsMentioned: [], competitorsCited: [], citedDomains: [],
    },
  };
}

describe("question-cluster bootstrap", () => {
  it("draws whole questions with replacement and retains unequal answer counts", () => {
    const [first, ...others] = config.prompts;
    const records = [
      ...Array.from({ length: 9 }, (_, i) => answer(first, true, i + 1)),
      ...others.map((prompt) => answer(prompt, false)),
    ];
    const { overall } = summarize(records, config, ["openai"]);
    expect(overall.mentionRate).toEqual(wilson(9, 12));
    // At the 97.5th percentile, three draws of the first question yield 27/28 hits.
    expect(overall.questionBootstrap).toEqual({
      questions: 4, intervals: {
        mentionRate: { low: 0, high: 0.964 }, citationRate: { low: 0.036, high: 1 }, sourceRate: { low: 1, high: 1 },
      },
    });
    const repeated = records.flatMap((r) => [r, { ...r, run: r.run + 10 }]).reverse();
    expect(summarize(repeated, config, ["openai"]).overall.questionBootstrap).toEqual(overall.questionBootstrap);
  });

  it("counts a question once across engines and keeps API and CLI channels independent", () => {
    const records = config.prompts.flatMap((prompt, i) => [
      answer(prompt, i < 2), answer(prompt, i >= 2, 1, "gemini"), answer(prompt, false, 1, "codex"),
    ]);
    const summary = summarize(records, config, ["openai", "gemini", "codex"]);
    expect(summary.overall.questionBootstrap).toBeUndefined();
    expect(summary.byChannel?.api?.metrics.questionBootstrap).toMatchObject({
      questions: 4, intervals: { mentionRate: { low: 0.5, high: 0.5 } },
    });
    expect(summary.byChannel?.cli?.metrics.questionBootstrap?.intervals?.mentionRate).toEqual({ low: 0, high: 0 });
    expect(summary.byEngine.openai?.questionBootstrap?.intervals?.mentionRate).toEqual({ low: 0, high: 1 });
  });

  it("requires two measured questions and preserves unavailable values through JSON and both renderers", () => {
    const records: AnswerRecord[] = [
      answer("パン", true), answer("パン", false, 2),
      { ...answer("Pain", false), ok: false, state: "error" },
      { ...answer("خبز", false), ok: false, state: "rate_limited" },
      { ...answer("Bread", false), ok: false, state: "pending" },
      { ...answer("パン", false, 1, "codex"), analysis: undefined },
    ];
    const engines: EngineId[] = ["openai", "codex"];
    const summary = summarize(records, config, engines);
    expect(summary.byEngine.openai?.questionBootstrap).toEqual({ questions: 1, intervals: null });
    expect(summary.byEngine.codex?.questionBootstrap).toEqual({ questions: 0, intervals: null });
    const report: VisibilityReport = {
      tool: "geocheck", kind: "visibility", version: "0.3.0", createdAt: "2026-01-01",
      ...config, engines: engines.map((id) => ({ id, model: "example" })), runs: 2, results: records, summary,
    };
    const saved = JSON.parse(JSON.stringify(report)) as VisibilityReport;
    expect(formatVisibilityMarkdown(saved)).toContain("| All API engines | 1 | n/a | n/a | n/a |");
    expect(formatVisibilityText(saved)).toMatch(/All CLI agents\s+0\s+n\/a\s+n\/a\s+n\/a/);
    for (const metrics of Object.values(saved.summary.byEngine)) delete metrics.questionBootstrap;
    for (const channel of Object.values(saved.summary.byChannel!)) delete channel.metrics.questionBootstrap;
    expect(formatVisibilityText(saved)).not.toContain("bootstrap");
    expect(formatVisibilityMarkdown(saved)).not.toContain("bootstrap");
  });
});
