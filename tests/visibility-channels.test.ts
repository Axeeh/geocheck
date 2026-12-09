import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { visibilityCommand } from "../src/commands.js";
import { channelSummaries, compareVisibility, runVisibility } from "../src/index.js";
import type { EngineAnswer, EngineId, VisibilityReport } from "../src/index.js";
import * as cliEngines from "../src/visibility/cli-engines.js";
import { readVisibilityConfig } from "../src/visibility/config.js";
import * as engineAdapters from "../src/visibility/engines.js";
import * as visibilityRunner from "../src/visibility/run.js";

const [bread, pastry, rolls] = ["食パンを買える店", "菓子パンを買える店", "ロールパンを買える店"];
const config = readVisibilityConfig({
  brand: "星野ベーカリー",
  domain: "example.com",
  competitors: [{ name: "月見ベーカリー", domain: "月見.example" }],
  language: "ja",
  prompts: [bread, pastry, rolls],
});

const answer = (text: string, url: string): EngineAnswer => ({
  text, citations: [{ url }], sources: [], model: "m",
});
const brand = answer("星野ベーカリーがおすすめです。", "https://example.com/");
const competitor = answer("月見ベーカリーがおすすめです。", "https://月見.example/");

function measure(engines: EngineId[], reply: (engine: EngineId, prompt: string) => EngineAnswer, runs = 1) {
  return runVisibility({
    config,
    engines: engines.map((id) => ({ id, apiKey: "fake-key" })),
    runs,
    concurrency: 1,
    ask: async (id, { prompt }) => reply(id, prompt),
  });
}

function legacyReport(report: VisibilityReport, withResults = true): VisibilityReport {
  const legacy = { ...report, summary: { ...report.summary } };
  delete legacy.summary.byChannel;
  delete legacy.summary.mixedChannels;
  if (!withResults) Reflect.deleteProperty(legacy, "results");
  return legacy;
}

function mentionChanges(comparison: ReturnType<typeof compareVisibility>) {
  return comparison.changes.filter((change) => change.metric === "mentionRate");
}

describe("channel summaries", () => {
  it.each([{ channel: "api", engine: "openai" }, { channel: "cli", engine: "codex" }] as const)(
    "summarizes a $channel-only run",
    async ({ channel, engine }) => {
      const { summary } = await measure([engine], () => brand);
      expect(summary.mixedChannels).not.toBe(true);
      expect(summary.byChannel).toEqual({
        [channel]: {
          channel, engines: [engine], metrics: summary.overall,
          competitors: summary.competitors, topDomains: summary.topDomains,
        },
      });
    },
  );

  it("keeps metrics, competitors and IDN citations separate in a mixed run", async () => {
    const report = await measure(["openai", "codex", "perplexity"], (id) => id === "codex" ? competitor : brand);
    const { summary } = report;
    const channels = channelSummaries(report);

    expect(channels).toBe(summary.byChannel);
    expect(summary.mixedChannels).toBe(true);
    expect(summary.overall).toMatchObject({ answers: 9, mentionRate: { value: 0.667 }, citationRate: { value: 0.667 } });
    expect(summary.competitors).toEqual([{ name: "月見ベーカリー", mentionRate: 0.333, citationRate: 0.333, shareOfVoice: 0.333 }]);
    expect(summary.topDomains.map((domain) => domain.answers)).toEqual([6, 3]);

    expect(channels.api).toMatchObject({
      channel: "api", engines: ["openai", "perplexity"],
      metrics: { answers: 6, mentionRate: { value: 1 }, citationRate: { value: 1 } },
      competitors: [{ name: "月見ベーカリー", mentionRate: 0, citationRate: 0, shareOfVoice: 0 }],
      topDomains: [{ domain: "example.com", answers: 6, owner: "you" }],
    });
    expect(channels.cli).toMatchObject({
      channel: "cli", engines: ["codex"],
      metrics: { answers: 3, mentionRate: { value: 0 }, citationRate: { value: 0 } },
      competitors: [{ name: "月見ベーカリー", mentionRate: 1, citationRate: 1, shareOfVoice: 1 }],
      topDomains: [{ domain: config.competitors![0].domain, answers: 3, owner: "competitor", name: "月見ベーカリー" }],
    });
  });

  it("includes a configured channel even when every answer in it failed", async () => {
    const { summary } = await measure(["openai", "codex"], (id) => {
      if (id === "codex") throw new Error("Fake CLI failure");
      return brand;
    });
    expect(summary.byChannel?.cli).toMatchObject({
      metrics: { answers: 0, failed: 3, mentionRate: null, citationRate: null },
      competitors: [{ mentionRate: null, citationRate: null }],
      topDomains: [],
    });
  });

  it("derives only channel metrics when a legacy report has results", async () => {
    const report = await measure(["openai", "codex", "perplexity"], (id) => id === "codex" ? competitor : brand);
    expect(channelSummaries(legacyReport(report))).toEqual({
      api: { channel: "api", engines: ["openai", "perplexity"], metrics: report.summary.byChannel?.api?.metrics },
      cli: { channel: "cli", engines: ["codex"], metrics: report.summary.byChannel?.cli?.metrics },
    });
  });

  it("uses only available channel-specific metrics when a legacy report lacks results", async () => {
    const single = await measure(["openai", "perplexity"], () => brand);
    expect(channelSummaries(legacyReport(single, false))).toEqual({
      api: { channel: "api", engines: ["openai", "perplexity"], metrics: single.summary.overall },
    });

    const mixed = await measure(["openai", "perplexity", "codex"], (id) => id === "codex" ? competitor : brand);
    expect(channelSummaries(legacyReport(mixed, false))).toEqual({
      cli: { channel: "cli", engines: ["codex"], metrics: mixed.summary.byEngine.codex },
    });
    const withoutEngineMetrics = legacyReport(mixed, false);
    withoutEngineMetrics.summary.byEngine = {};
    expect(channelSummaries(withoutEngineMetrics)).toEqual({});
  });
});

describe("channel comparisons", () => {
  it.each(["openai", "codex"] as const)("keeps overall and top-level prompt changes for %s alone", async (id) => {
    const before = await measure([id], () => competitor, 10);
    const after = await measure([id], () => brand, 10);
    const comparison = compareVisibility(before, after);
    expect(mentionChanges(comparison)).toEqual([
      { scope: "overall", metric: "mentionRate", before: 0, after: 1, delta: 100, significant: true },
      { scope: id, metric: "mentionRate", before: 0, after: 1, delta: 100, significant: true },
    ]);
    expect(comparison).toMatchObject({ gained: config.prompts, lost: [] });
    expect(comparison.byChannel).toBeUndefined();
    expect(comparison.warnings).toBeUndefined();
  });

  it("compares mixed runs by channel with independent prompt changes", async () => {
    const before = await measure(["openai", "codex"], (id, prompt) => (id === "openai") === (prompt === pastry) ? brand : competitor, 10);
    const after = await measure(["codex", "openai"], (id, prompt) => (id === "codex") === (prompt === pastry) ? brand : competitor, 10);
    const comparison = compareVisibility(legacyReport(before), after);

    expect(mentionChanges(comparison)).toEqual([
      { scope: "api", metric: "mentionRate", before: 0.333, after: 0.667, delta: 33.4, significant: true },
      { scope: "cli", metric: "mentionRate", before: 0.667, after: 0.333, delta: -33.4, significant: true },
      expect.objectContaining({ scope: "codex", delta: -33.4 }),
      expect.objectContaining({ scope: "openai", delta: 33.4 }),
    ]);
    expect(comparison).toMatchObject({ gained: [], lost: [], byChannel: {
      api: { gained: [bread, rolls], lost: [pastry] },
      cli: { gained: [pastry], lost: [bread, rolls] },
    } });
  });

  it("compares only the API channel against an API-only run and warns about CLI", async () => {
    const before = await measure(["openai", "codex"], (id) => id === "codex" ? brand : competitor);
    const after = await measure(["openai"], () => brand);
    const comparison = compareVisibility(legacyReport(before, false), after);

    expect(mentionChanges(comparison).map(({ scope }) => scope)).toEqual(["api", "openai"]);
    expect(comparison.byChannel).toEqual({ api: { gained: config.prompts, lost: [] } });
    expect(comparison.warnings).toContain("CLI channel is present only in the baseline run.");
  });

  it("warns when single-channel runs share neither channel", async () => {
    const before = await measure(["openai"], () => competitor);
    const after = await measure(["codex"], () => brand);
    const comparison = compareVisibility(before, after);

    expect(comparison).toMatchObject({ changes: [], gained: [], lost: [] });
    expect(comparison.warnings).toEqual(expect.arrayContaining([
      "API channel is present only in the baseline run.",
      "CLI channel is present only in the current run.",
    ]));
  });

  it("suppresses a channel with different engine sets while comparing its shared engine", async () => {
    const before = await measure(["openai", "perplexity", "codex"], () => competitor);
    const after = await measure(["openai", "gemini", "codex"], () => brand);
    const comparison = compareVisibility(before, after);

    expect(mentionChanges(comparison).map(({ scope }) => scope)).toEqual(["cli", "openai", "codex"]);
    expect(comparison.byChannel).toEqual({ cli: { gained: config.prompts, lost: [] } });
    expect(comparison.warnings).toContainEqual(expect.stringMatching(/API channel.*different engine sets/));
  });

  it("restricts partial channel coverage to shared measured engine and prompt pairs", async () => {
    const engines: EngineId[] = ["openai", "perplexity", "codex"];
    const before = await measure(engines, (id, prompt) => {
      if (id === "perplexity" && prompt === pastry) throw new Error("Fake API failure");
      return id === "codex" ? competitor : brand;
    });
    const after = await measure(engines, (id, prompt) =>
      id === "codex" || (id === "perplexity" && prompt === pastry) ? competitor : brand,
    );
    const comparison = compareVisibility(before, after);

    expect(after.summary.byChannel?.api?.metrics.mentionRate?.value).toBe(0.833);
    expect(mentionChanges(comparison)).toContainEqual(expect.objectContaining({ scope: "api", before: 1, after: 1, delta: 0 }));
    expect(comparison.byChannel?.api).toEqual({ gained: [], lost: [] });
    expect(comparison.warnings).toContainEqual(expect.stringMatching(/API channel.*5 shared measured engine\/question pair/));
  });

  it("suppresses changes from mismatched weights within the API channel", async () => {
    const weighted = (sparseEngine: EngineId) => {
      const seen = new Set<string>();
      return measure(["openai", "perplexity", "codex"], (id, prompt) => {
        if (id === sparseEngine) {
          if (seen.has(prompt)) throw new Error("Fake API failure");
          seen.add(prompt);
        }
        return id === "openai" ? brand : competitor;
      }, 10);
    };
    const comparison = compareVisibility(await weighted("openai"), await weighted("perplexity"));

    expect(comparison.changes.some((change) => change.scope === "api")).toBe(false);
    expect(mentionChanges(comparison).map(({ scope }) => scope)).toEqual(["cli", "openai", "perplexity", "codex"]);
    expect(comparison.byChannel?.api).toEqual({ gained: [], lost: [] });
    expect(comparison.warnings).toEqual(expect.arrayContaining([
      expect.stringMatching(/API channel comparison suppressed because sample weights/),
      expect.stringMatching(/Skipped API channel gained\/lost classification for 3 question/),
    ]));
  });
});

it("prints channel clauses when writing a mixed visibility report to a file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "geocheck-channel-output-"));
  const configPath = join(dir, "visibility.json");
  const outputPath = join(dir, "report.json");
  const run = visibilityRunner.runVisibility;
  const runner = vi.spyOn(visibilityRunner, "runVisibility").mockImplementation((options) => run({
    ...options,
    ask: async (id) => id === "openai" ? brand : competitor,
  }));
  const key = vi.spyOn(engineAdapters, "engineKey").mockReturnValue("fake-key");
  const command = vi.spyOn(cliEngines, "findCommand").mockReturnValue("fake-codex");
  const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  try {
    await writeFile(configPath, JSON.stringify(config));
    const args = [configPath, "--format", "json", "--output", outputPath, "--quiet", "--engines"];
    expect(await visibilityCommand([...args, "codex,openai"], "0.3.0")).toBe(0);
    expect(stdout).toHaveBeenLastCalledWith(
      `星野ベーカリー: API engines: mentioned in 100% of 3 answers, cited in 100%. CLI agents: mentioned in 0% of 3 answers, cited in 0%.\nReport written to ${outputPath}\n`,
    );
    expect(await visibilityCommand([...args, "openai"], "0.3.0")).toBe(0);
    expect(stdout).toHaveBeenLastCalledWith(
      `星野ベーカリー: mentioned in 100% of 3 answers, cited in 100%.\nReport written to ${outputPath}\n`,
    );
  } finally {
    stdout.mockRestore();
    command.mockRestore();
    key.mockRestore();
    runner.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

describe("channel comparisons after review", () => {
  it("adds no channel warning when both runs mix the same channels", async () => {
    const before = await measure(["openai", "codex"], () => competitor, 10);
    const after = await measure(["openai", "codex"], () => brand, 10);
    const comparison = compareVisibility(before, after);
    expect(mentionChanges(comparison).map(({ scope }) => scope)).toEqual(["api", "cli", "openai", "codex"]);
    expect(comparison.warnings).toBeUndefined();
  });

  it("compares a baseline without raw results when the current run adds questions", async () => {
    const before = await measure(["openai", "codex"], () => competitor, 10);
    const extra = "バゲットを買える店";
    const after = await runVisibility({
      config: readVisibilityConfig({ ...config, prompts: [...config.prompts, extra] }),
      engines: [{ id: "openai", apiKey: "fake-key" }, { id: "codex", apiKey: "fake-key" }],
      runs: 10,
      concurrency: 1,
      ask: async () => brand,
    });
    const comparison = compareVisibility(legacyReport(before, false), after);
    expect(mentionChanges(comparison).map(({ scope }) => scope)).toContain("api");
    expect(comparison.warnings?.some((w) => w.includes("raw results were unavailable"))).not.toBe(true);
  });

  it("omits byChannel when no channel is compared and says when nothing is shared", async () => {
    const before = await measure(["openai", "perplexity", "codex"], () => competitor);
    const after = await measure(["openai"], () => brand);
    expect(compareVisibility(before, after).byChannel).toBeUndefined();

    const mixed = await measure(["openai", "codex"], () => brand);
    const noCli = await measure(["openai", "codex"], (id) => {
      if (id === "codex") throw new Error("Fake CLI failure");
      return brand;
    });
    const comparison = compareVisibility(mixed, noCli);
    expect(comparison.warnings).toContain("CLI channel comparison suppressed because baseline and current runs share no measured engine/question pairs.");
  });
});
