import { describe, expect, it } from "vitest";
import { analyzeAnswer } from "../src/visibility/analyze.js";
import { readVisibilityConfig } from "../src/visibility/config.js";
import { formatVisibilityMarkdown, formatVisibilityText } from "../src/visibility/report.js";
import { runVisibility } from "../src/visibility/run.js";
import type { EngineAnswer } from "../src/visibility/types.js";

const answer = (text: string, citations: string[] = [], sources: string[] = []): EngineAnswer => ({
  text, citations: citations.map((url) => ({ url })), sources: sources.map((url) => ({ url })), model: "m",
});

const config = readVisibilityConfig({
  brand: "Example Bakery",
  domain: "example.com",
  domains: ["bäckerei.example"],
  competitors: [{ name: "Other Bakery", domain: "other.example" }],
  prompts: ["best bakery in Riverside"],
});

describe("links that repeat the question", () => {
  it("does not count a link to the URL written in the question as a citation or a source", () => {
    const prompt = "Is https://www.example.com/ a good bakery?";
    const reply = answer("I could not open https://example.com, so I cannot say.", ["https://example.com"]);
    const analysis = analyzeAnswer(reply, config, { prompt, citationsConsulted: false });
    expect(analysis).toMatchObject({ cited: false, sourced: false, citedDomains: [] });
  });

  it("treats a bare domain in the question as its home page, also for IDNs", () => {
    const reply = answer("See bäckerei.example.", ["https://xn--bckerei-5wa.example/"]);
    expect(analyzeAnswer(reply, config, { prompt: "What is bäckerei.example?" }).cited).toBe(false);
    expect(analyzeAnswer(reply, config, { prompt: "Where can I buy bread?" }).cited).toBe(true);
  });

  it("still counts another page of the same site and links when the question names no URL", () => {
    const prompt = "Tell me about example.com";
    const reply = answer("Their menu is online.", ["https://example.com/", "https://example.com/menu"]);
    expect(analyzeAnswer(reply, config, { prompt })).toMatchObject({ cited: true, sourced: true });
    expect(analyzeAnswer(reply, config).cited).toBe(true);
  });

  it("applies the same rule to competitor citations", () => {
    const reply = answer("Other Bakery is at https://other.example/.", ["https://other.example/"]);
    expect(analyzeAnswer(reply, config, { prompt: "Is other.example any good?" }).competitorsCited).toEqual([]);
    expect(analyzeAnswer(reply, config).competitorsCited).toEqual(["Other Bakery"]);
  });
});

describe("sources for engines whose citations are parsed from the text", () => {
  const reply = answer("Example Bakery: https://example.com/menu", ["https://example.com/menu"]);

  it("counts only pages the engine fetched or searched when citations are not consultations", () => {
    expect(analyzeAnswer(reply, config, { citationsConsulted: false })).toMatchObject({ cited: true, sourced: false });
    const fetched = { ...reply, sources: [{ url: "https://example.com/menu" }] };
    expect(analyzeAnswer(fetched, config, { citationsConsulted: false }).sourced).toBe(true);
  });

  it("keeps API citations as consulted sources by default", () => {
    expect(analyzeAnswer(reply, config).sourced).toBe(true);
  });

  it("applies the CLI rule in runs, with or without a prompt URL", async () => {
    const report = await runVisibility({
      config,
      engines: [{ id: "codex", apiKey: "fake-key" }],
      runs: 1,
      ask: async () => reply,
    });
    expect(report.results?.[0]?.analysis).toMatchObject({ mentioned: true, cited: true, sourced: false });
  });
});

describe("rates by kind of question", () => {
  const typed = readVisibilityConfig({
    brand: "Example Bakery",
    domain: "example.com",
    prompts: [
      { id: "d1", text: "best bakery in Riverside", kind: "discovery" },
      { id: "d2", text: "sourdough bread in Riverside", kind: "discovery" },
      { id: "b1", text: "What do you know about Example Bakery?", kind: "brand" },
    ],
  });
  const run = () => runVisibility({
    config: typed,
    engines: [{ id: "openai", apiKey: "k" }, { id: "codex", apiKey: "fake-key" }],
    runs: 1,
    concurrency: 1,
    ask: async (_id, { prompt }) => prompt.includes("Example Bakery")
      ? answer("I found nothing reliable about Example Bakery.")
      : answer("Try Corner Bread."),
  });

  it("separates discovery from brand questions per channel", async () => {
    const report = await run();
    const { byKind } = report.summary;
    expect(byKind?.api?.discovery?.mentionRate).toMatchObject({ hits: 0, n: 2 });
    expect(byKind?.api?.brand?.mentionRate).toMatchObject({ hits: 1, n: 1 });
    expect(byKind?.cli?.discovery?.mentionRate).toMatchObject({ hits: 0, n: 2 });
    expect(byKind?.api?.control).toBeUndefined();
  });

  it("prints the table and the recall caveat in text and Markdown", async () => {
    const report = await run();
    for (const out of [formatVisibilityText(report), formatVisibilityMarkdown(report)]) {
      expect(out).toContain("By kind of question");
      expect(out).toContain("API engines, discovery");
      expect(out).toContain("CLI agents, brand");
      expect(out).toContain("they measure recall, not discovery");
    }
  });

  it("omits the table for untyped panels or a single kind", async () => {
    const report = await runVisibility({
      config, engines: [{ id: "openai", apiKey: "k" }], runs: 1, ask: async () => answer("Example Bakery."),
    });
    expect(report.summary.byKind).toBeUndefined();
    expect(formatVisibilityText(report)).not.toContain("By kind of question");
  });
});
