import { describe, expect, it } from "vitest";
import { analyzeAnswer, summarize } from "../src/visibility/analyze.js";
import { readVisibilityConfig } from "../src/visibility/config.js";
import { formatEvaluationMarkdown, formatEvaluationText } from "../src/visibility/label-report.js";
import { answerId, createLabels, evaluateLabels, labelAnswers, labelQueue, labelTemplate, mergeLabels, readLabels, type LabelIO } from "../src/visibility/labels.js";
import type { AnswerLabel, AnswerRecord, EngineId, VisibilityConfig, VisibilityLabels, VisibilityReport } from "../src/visibility/types.js";

// "Corner" is a brand made of a common word: the matching counts every corner.
const config = readVisibilityConfig({
  brand: "Corner", domain: "corner.example", competitors: [{ name: "Other Bakery" }, { name: "Bread Co" }],
  prompts: ["best bakery", "where to eat", "what is a right angle"],
});

const answer = (prompt: string, text: string, engine: EngineId = "openai", run = 1, cfg: VisibilityConfig = config): AnswerRecord => ({
  prompt, engine, run, text, model: "m", ok: true, state: "completed", citations: [], sources: [],
  analysis: analyzeAnswer({ text, citations: [], sources: [] }, cfg, { prompt }),
});

function report(results: AnswerRecord[], cfg: VisibilityConfig = config): VisibilityReport {
  const engines = [...new Set(results.map((r) => r.engine))];
  return {
    tool: "geocheck", kind: "visibility", version: "0.4.0", createdAt: "2026-12-01T10:00:00.000Z", brand: cfg.brand, domain: cfg.domain,
    runs: 1, engines: engines.map((id) => ({ id, model: "m" })), prompts: cfg.prompts, results, summary: summarize(results, cfg, engines),
  };
}

const GOOD = answer("best bakery", "Go to Corner, then Other Bakery.");
const FALSE_MATCH = answer("what is a right angle", "A corner of 90 degrees.");
const MISSED = answer("where to eat", "The Cornr bakery is lovely.");
const NONE = answer("where to eat", "Try Bread Co.", "openai", 2);
const all = report([GOOD, FALSE_MATCH, MISSED, NONE]);

const label = (a: AnswerRecord, mentioned: AnswerLabel["mentioned"], competitors: AnswerLabel["competitors"] = {}): AnswerLabel =>
  ({ id: answerId(a), engine: a.engine, prompt: a.prompt, run: a.run, mentioned, competitors });
const file = (labels: AnswerLabel[], r = all): VisibilityLabels => ({ ...createLabels(r), labels });

/** Types the given lines, then closes the input. Keeps what was shown and saved. */
function typing(...lines: string[]) {
  const out = { shown: "", saves: [] as AnswerLabel[] };
  const io: LabelIO = {
    ask: async (q) => { out.shown += q; return lines.length ? lines.shift()! : null; },
    write: (t) => { out.shown += t; },
    save: (l) => { out.saves.push(structuredClone(l)); },
  };
  return { io, out };
}

describe("label queue", () => {
  it("ties an id to the question, the engine, the run and the text", () => {
    expect(answerId(GOOD)).toMatch(/^[0-9a-f]{16}$/);
    expect(answerId({ ...GOOD })).toBe(answerId(GOOD));
    for (const change of [{ text: "x" }, { run: 2 }, { engine: "gemini" as const }, { prompt: "x" }]) expect(answerId({ ...GOOD, ...change })).not.toBe(answerId(GOOD));
  });
  it("orders answers the same way whatever the order of the report, and leaves out what was not measured", () => {
    const failed: AnswerRecord = { prompt: "best bakery", engine: "openai", model: "m", run: 3, ok: false, state: "error", error: "x" };
    const ids = labelQueue(all).map((q) => q.id);
    expect(ids).toHaveLength(4);
    expect(ids).toEqual([...ids].sort());
    expect(labelQueue(report([NONE, failed, MISSED, FALSE_MATCH, GOOD])).map((q) => q.id)).toEqual(ids);
    expect(labelQueue(all, ["gemini"])).toEqual([]);
  });
});

describe("labelling answers", () => {
  it("records the brand and the competitors, saves after every answer and never shows the verdict", async () => {
    const { io, out } = typing("y", "1", "n", "0", "u", "1 2", "maybe", "n", "9", "2,");
    const { labels, added, remaining } = await labelAnswers(all, createLabels(all), io);
    expect({ added, remaining }).toEqual({ added: 4, remaining: 0 });
    expect(labels.labels.map((l) => l.mentioned)).toEqual([true, false, "unsure", false]);
    expect(labels.labels.map((l) => l.competitors)).toEqual([
      { "Other Bakery": true, "Bread Co": false }, { "Other Bakery": false, "Bread Co": false },
      { "Other Bakery": true, "Bread Co": true }, { "Other Bakery": false, "Bread Co": true },
    ]);
    expect(labels.labels.map((l) => l.id)).toEqual(labelQueue(all).map((q) => q.id));
    expect(mergeLabels(createLabels(all), out.saves).labels).toEqual(labels.labels);
    expect(readLabels(JSON.parse(JSON.stringify(labels)))).toEqual(labels);
    expect(out.shown).not.toMatch(/mentioned|counted|verdict/i);
  });
  it("keeps what was labelled when the input closes, and goes on from there", async () => {
    const first = typing("y", "0", "n");
    const stopped = await labelAnswers(all, createLabels(all), first.io);
    expect(stopped).toMatchObject({ added: 1, remaining: 3 });
    expect(stopped.labels.labels[1]).toMatchObject({ mentioned: false, competitors: {} });
    // The brand was already answered: only the competitors are asked, and a skipped question is not asked again.
    const second = typing("2", "y", "s", "q");
    const resumed = await labelAnswers(all, stopped.labels, second.io);
    expect(resumed).toMatchObject({ added: 2, remaining: 1 });
    expect(resumed.labels.labels[0]).toEqual(stopped.labels.labels[0]);
    expect(resumed.labels.labels[1]).toMatchObject({ mentioned: false, competitors: { "Other Bakery": false, "Bread Co": true } });
    expect(resumed.labels.labels[2]).toMatchObject({ mentioned: true, competitors: { "Other Bakery": null, "Bread Co": null } });
    expect(second.out.shown).toContain("Answer 1 of 3");
    expect((await labelAnswers(all, resumed.labels, typing().io)).remaining).toBe(1);
  });
  it("skips, goes back, corrects and respects the limit", async () => {
    const { io } = typing("b", "s", "b", "y", "b", "n", "0", "y", "0");
    const { labels, added, remaining } = await labelAnswers(all, createLabels(all), io, { limit: 2 });
    expect({ added, remaining }).toEqual({ added: 2, remaining: 2 });
    expect(labels.labels.map((l) => l.mentioned)).toEqual([false, true]);
  });
  it("keeps the competitors already given when the brand is answered again", async () => {
    const { labels } = await labelAnswers(all, createLabels(all), typing("y", "1", "b", "n", "q").io);
    expect(labels.labels).toHaveLength(1);
    expect(labels.labels[0]).toMatchObject({ mentioned: false, competitors: { "Other Bakery": true, "Bread Co": false } });
  });
  it("strips terminal control sequences from answers", async () => {
    const r = report([answer("best bakery", "Go\u001b]0;owned\u0007 to\u001b[2J Corner\r\n\tnow\u009b31m")]);
    const { io, out } = typing("q");
    await labelAnswers(r, createLabels(r), io);
    expect(out.shown).toContain("Corner\n\tnow");
    expect(out.shown).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
  });
  it("refuses the labels of another domain", async () => {
    await expect(labelAnswers(all, { ...createLabels(all), domain: "other.example" }, typing().io)).rejects.toThrow("other.example");
    await expect(labelAnswers(all, { ...createLabels(all), brand: "Sister Brand" }, typing().io)).rejects.toThrow("Sister Brand");
    expect(() => evaluateLabels(all, { ...file([label(GOOD, true)]), brand: "Sister Brand" })).toThrow("Sister Brand");
  });
});

describe("labels of two sessions", () => {
  it("adds only what was just given, so a stale copy erases nothing", async () => {
    const start = createLabels(all);
    const a = typing("y", "1"), b = typing("n");
    await labelAnswers(all, start, a.io, { limit: 1 });
    await labelAnswers(all, start, b.io, { limit: 1 });
    expect(b.out.saves).toHaveLength(1);
    const both = mergeLabels(mergeLabels(start, a.out.saves), b.out.saves);
    expect(both.labels).toHaveLength(1);
    expect(both.labels[0]).toMatchObject({ mentioned: false, competitors: { "Other Bakery": true, "Bread Co": false } });
    // A skip is not an answer either.
    const skipped = typing("y", "s");
    await labelAnswers(all, start, skipped.io, { limit: 1 });
    expect(mergeLabels(both, skipped.out.saves).labels[0]).toMatchObject({ mentioned: true, competitors: { "Other Bakery": true, "Bread Co": false } });
  });
  it("does not take the empty values of a template for a skipped question", async () => {
    const template = labelTemplate(all, createLabels(all));
    const first = typing("y");
    await labelAnswers(all, template, first.io, { limit: 1 });
    const saved = mergeLabels(template, first.out.saves);
    expect(saved.labels[0]).toMatchObject({ mentioned: true, competitors: {}, answer: expect.any(String) });
    const second = await labelAnswers(all, saved, typing("2").io);
    expect(second).toMatchObject({ added: 1, remaining: 3 });
    expect(second.labels.labels[0]).toMatchObject({ mentioned: true, competitors: { "Other Bakery": false, "Bread Co": true } });
    // Same for a template filled in by hand only in part.
    const byHand = { ...template, labels: template.labels.map((l) => ({ ...l, mentioned: true, competitors: { "Other Bakery": true, "Bread Co": null } })) };
    const third = await labelAnswers(all, byHand, typing("s").io, { limit: 1 });
    expect(third).toMatchObject({ added: 1, remaining: 3 });
    expect(third.labels.labels[0].competitors).toEqual({ "Other Bakery": true, "Bread Co": null });
  });
});

describe("labels file", () => {
  it("writes a template once per answer and keeps the labels already given", () => {
    const given = file([label(GOOD, true, { "Other Bakery": true })]);
    const template = labelTemplate(all, given);
    expect(template.labels).toHaveLength(4);
    expect(template.labels[0]).toEqual(given.labels[0]);
    expect(template.labels[1]).toMatchObject({ mentioned: null, competitors: { "Other Bakery": null, "Bread Co": null } });
    expect(template.labels.slice(1).every((l) => l.answer)).toBe(true);
    expect(labelTemplate(all, template)).toEqual(template);
    expect(evaluateLabels(all, template).counts).toMatchObject({ labeled: 1, unmatched: 0 });
  });
  it("rejects files it cannot trust", () => {
    const ok = file([label(GOOD, true)]);
    expect(() => readLabels(all)).toThrow("not a geocheck labels file");
    expect(() => readLabels({ ...ok, schemaVersion: 2 })).toThrow("schema version 2");
    expect(() => readLabels({ ...ok, labels: [{ ...ok.labels[0], mentioned: "yes" }] })).toThrow('"mentioned"');
    expect(() => readLabels({ ...ok, labels: [{ ...ok.labels[0], competitors: { A: "no" } }] })).toThrow('"competitors"');
    expect(() => readLabels({ ...ok, labels: [ok.labels[0], ok.labels[0]] })).toThrow("repeats the id");
    expect(() => readLabels({ ...ok, labels: [{ mentioned: true }] })).toThrow("has no id");
  });
});

describe("evaluating the matching", () => {
  const labels = file([
    label(GOOD, true, { "Other Bakery": true, "Bread Co": false }), label(FALSE_MATCH, false, { "Other Bakery": false }),
    label(MISSED, true), label(NONE, false, { "Bread Co": true }),
  ]);
  it("counts right, wrong and missed matches with their rates", () => {
    const e = evaluateLabels(all, labels, { version: "0.4.0" });
    expect(e.counts).toEqual({ answers: 4, labeled: 4, unsure: 0, unmatched: 0 });
    expect(e.channels).toHaveLength(1);
    expect(e.channels[0].brand).toMatchObject({
      labeled: 4, truePositives: 1, falsePositives: 1, falseNegatives: 1, trueNegatives: 1,
      precision: { value: 0.5, n: 2 }, recall: { value: 0.5, n: 2 }, agreement: { value: 0.5, n: 4 }, toolRate: { hits: 2 }, labelRate: { hits: 2 },
    });
    // Only the names a label speaks about are compared.
    expect(e.channels[0].competitors.map((c) => [c.name, c.labeled, c.agreement!.value])).toEqual([["Other Bakery", 2, 1], ["Bread Co", 2, 1]]);
    expect(e.disagreements.map((d) => [d.error, d.prompt]).sort()).toEqual([["false-match", "what is a right angle"], ["missed", "where to eat"]]);
  });
  it("matches the saved answers again with another config", () => {
    const better: VisibilityConfig = { ...config, brand: "Cornr", aliases: ["Go to Corner"] };
    const e = evaluateLabels(all, labels, { config: better });
    expect(e.matching).toBe("config");
    expect(e).toMatchObject({ brand: "Corner", configBrand: "Cornr" });
    expect(formatEvaluationText(e)).toContain("The config calls the brand Cornr. The labels say which answers name Corner");
    expect(formatEvaluationText(evaluateLabels(all, labels, { config }))).not.toContain("The config calls");
    expect(e.channels[0].brand.agreement).toMatchObject({ value: 1, n: 4 });
    expect(e.disagreements).toEqual([]);
    expect(e.ignoredNames).toEqual([]);
    const renamed = evaluateLabels(all, labels, { config: { ...better, competitors: [{ name: "Other Bakery Ltd" }, { name: "Bread Co" }] } });
    expect(renamed.ignoredNames).toEqual(["Other Bakery"]);
    expect(formatEvaluationText(renamed)).toContain("no competitor with this exact name: Other Bakery");
    expect(() => evaluateLabels(all, labels, { config: { ...config, domain: "other.example" } })).toThrow("other.example");
  });
  it("keeps API engines and CLI agents apart", () => {
    const cli = answer("best bakery", "Corner is fine.", "codex");
    const gemini = answer("best bakery", "Corner is fine.", "gemini");
    const mixed = report([GOOD, gemini, cli]);
    const e = evaluateLabels(mixed, file([label(GOOD, true), label(gemini, false), label(cli, true)], mixed));
    expect(e.channels.map((c) => [c.channel, c.brand.labeled])).toEqual([["api", 2], ["cli", 1]]);
    expect(e.channels[0].byEngine.openai!.precision!.value).toBe(1);
    expect(e.channels[0].byEngine.gemini!.precision!.value).toBe(0);
    const text = formatEvaluationText(e);
    expect(text).toContain("API engines");
    expect(text).toContain("CLI agents");
    expect(text).toContain("Corner, Gemini");
  });
  it("leaves out unsure, unlabelled and unknown answers, and divides nothing by zero", () => {
    const gone = label({ ...GOOD, text: "another answer" }, true);
    const e = evaluateLabels(all, file([label(NONE, false), label(GOOD, "unsure"), label(MISSED, null), gone]));
    expect(e.counts).toEqual({ answers: 4, labeled: 1, unsure: 1, unmatched: 1 });
    expect(e.channels[0].brand).toMatchObject({ precision: null, recall: null, agreement: { value: 1 } });
    expect(formatEvaluationText(e)).toContain("n/a");
    expect(evaluateLabels(all, file([])).channels).toEqual([]);
  });
  it("counts two competitors with the same name once", () => {
    const cfg = readVisibilityConfig({ ...config, competitors: [{ name: "Rival", domain: "rival.example" }, { name: "Rival", domain: "rival-two.example" }] });
    const a = answer("best bakery", "Ask Rival.", "openai", 1, cfg);
    const r = report([a], cfg);
    const labels = file([label(a, false, { Rival: false })], r);
    for (const e of [evaluateLabels(r, labels), evaluateLabels(r, labels, { config: cfg })]) {
      expect(e.channels[0].competitors.map((c) => [c.name, c.labeled])).toEqual([["Rival", 1]]);
      expect(e.disagreements).toHaveLength(1);
    }
  });
  it("keeps competitor labels of an answer whose brand is unsure", () => {
    const e = evaluateLabels(all, file([label(GOOD, "unsure", { "Other Bakery": true }), label(NONE, false)]));
    expect(e.channels[0].brand.labeled).toBe(1);
    expect(e.channels[0].competitors.map((c) => c.labeled)).toEqual([1]);
    expect(formatEvaluationText(e)).toContain("1 more marked unsure and left out of the rates of Corner");
  });
  it("prints report fields as plain text, whoever edited them", () => {
    const bad = "q\u001b[2J\nForged line | <b>x</b> `code`";
    const a = { ...answer("best bakery", "Corner."), prompt: bad, run: bad as unknown as number };
    const r = { ...report([a]), domain: bad, version: bad };
    const e = evaluateLabels(r, file([label(a, false)], r));
    for (const out of [formatEvaluationText(e), formatEvaluationMarkdown(e)]) {
      expect(out).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
      expect(out).not.toMatch(/^Forged/m);
    }
    expect(formatEvaluationMarkdown(e)).not.toMatch(/(?<!\\)(<b>|`code)/);
  });
  it("works with names in any script, inherited object keys included", () => {
    const cfg = readVisibilityConfig({ brand: "パン工房", domain: "例え.example", language: "ja-JP", competitors: [{ name: "constructor" }, { name: "Пекарня" }], prompts: ["おすすめのパン屋"] });
    const a = answer("おすすめのパン屋", "駅前のパン工房が人気です。", "openai", 1, cfg);
    const r = report([a], cfg);
    const e = evaluateLabels(r, file([label(a, true, { Пекарня: false })], r));
    expect(e.channels[0].brand.agreement!.value).toBe(1);
    expect(e.channels[0].competitors.map((c) => c.name)).toEqual(["Пекарня"]);
  });
  it("escapes answers in Markdown and shortens long ones around the name", () => {
    const long = answer("what is a right angle", `${"x ".repeat(400)}a corner | <img src=x> [link](https://evil.example) ${"y ".repeat(400)}`);
    const r = report([long]);
    const e = evaluateLabels(r, file([label(long, false)], r));
    expect(e.disagreements[0].excerpt).toContain("a corner");
    expect([...e.disagreements[0].excerpt].length).toBeLessThanOrEqual(246);
    const md = formatEvaluationMarkdown(e);
    expect(md).toContain("\\<img src=x\\>");
    expect(md).toContain("\\[link\\]");
  });
});
