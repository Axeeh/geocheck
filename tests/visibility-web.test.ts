import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { channelViews, historyEntry, readVisibilityReport } from "../src/dashboard/visibility-view.js";
import { computePanelHash, readVisibilityConfig } from "../src/visibility/config.js";
import type { VisibilityEngineInfo, VisibilityRun } from "../src/dashboard/contract.js";
// @ts-expect-error The dashboard's plain ES module has no type declarations.
import { configToForm, EMPTY_FORM, formToConfig, parseCompetitor, questionCount } from "../web/visibility-config.js";
// @ts-expect-error The dashboard's plain ES module has no type declarations.
import { draftFor, emptyDraft } from "../web/visibility-draft.js";
// @ts-expect-error The dashboard's plain ES module has no type declarations.
import { VISIBILITY_DICT } from "../web/i18n-visibility.js";

const typed = {
  brand: "星野ベーカリー",
  domain: "bäckerei.example",
  domains: ["hoshino.example"],
  aliases: ["Hoshino Bakery"],
  competitors: [{ name: "Mill, Stone & Co", domain: "mill.example", aliases: ["Mill"], domains: ["mill-shop.example"] }, { name: "Daily Loaf" }],
  language: "ja-JP",
  location: { country: "JP", city: "Kyoto", region: "Kansai", timezone: "Asia/Tokyo" },
  panelVersion: "2.0",
  models: { openai: "some-model" },
  prompts: [
    { id: "know-us", text: "星野ベーカリーを知っていますか", kind: "brand" },
    { id: "best", text: "京都のおすすめのパン屋", kind: "discovery" },
    { id: "tools", text: "京都の金物屋", kind: "control" },
  ],
};
const hash = (raw: unknown) => computePanelHash(readVisibilityConfig(raw));

describe("measurement form", () => {
  it("runs a loaded config as the same panel, hidden fields included", () => {
    const again = formToConfig(configToForm(typed), typed);
    expect(again).toEqual(typed);
    expect(hash(again)).toBe(hash(typed));
  });

  it("repeats a stored run, whose questions are in `panel`, as the same panel", () => {
    const stored = JSON.parse(JSON.stringify(readVisibilityConfig(typed)));
    expect(hash(formToConfig(configToForm(stored), stored))).toBe(hash(typed));
  });

  it("keeps a plain list of questions plain", () => {
    const plain = { brand: "Example Bakery", domain: "example.com", prompts: ["best bakery in Riverside", "sourdough in Riverside"] };
    const again = formToConfig(configToForm(plain), plain);
    expect(again).toEqual(plain);
    expect(hash(again)).toBe(hash(plain));
  });

  it("keeps questions with line breaks whole", () => {
    const text = "Plan a trip:\n  1. Kyoto\r\n2. Osaka";
    const panel = { ...typed, prompts: [{ id: "trip", text, kind: "discovery" }, ...typed.prompts] };
    const form = configToForm(panel);
    expect(questionCount(form)).toBe(4);
    expect(formToConfig(form, panel)).toEqual(panel);
    expect(hash(formToConfig(form, panel))).toBe(hash(panel));
    const plain = { brand: "Example Bakery", domain: "example.com", prompts: [text] };
    expect(formToConfig(configToForm(plain), plain)).toEqual(plain);
    // An edited question is a new one, still in one piece.
    expect(formToConfig({ ...configToForm(plain), discovery: form.discovery.split("\n")[0].replace("Kyoto", "Nara") }, plain).prompts).toEqual(["Plan a trip:\n  1. Nara\r\n2. Osaka"]);
    const alike = ["a\n b", "a\n  b", "a\r\n b", "a\r b", "a b", "a\u21b5 b", "a\\\n b", "a\\\u21b5 b", "a\\\\\u240d b", "a\\ b"];
    const many = { ...plain, prompts: alike };
    expect(formToConfig(configToForm(many), null).prompts.map((p: { text: string }) => p.text)).toEqual(alike);
  });

  it("does not carry the extra sites of a loaded config over to another business", () => {
    expect(formToConfig({ ...configToForm(typed), domain: "example.com" }, typed).domains).toBeUndefined();
  });

  it("opens the form for an audited site without mixing two businesses", () => {
    const draft = (domain: string) => ({ ...emptyDraft(), form: { ...EMPTY_FORM, domain, discovery: "best bakery" }, base: typed });
    for (const same of ["example.com", "https://www.Example.com/about", " EXAMPLE.com "]) expect(draftFor(draft(same), "www.example.com").form.discovery).toBe("best bakery");
    expect(draftFor(draft("bäckerei.example"), "xn--bckerei-5wa.example").form.discovery).toBe("best bakery");
    expect(draftFor(draft("other.example"), "example.com")).toEqual({ ...emptyDraft(), form: { ...EMPTY_FORM, domain: "example.com" } });
    expect(draftFor(draft(""), "example.com").form).toMatchObject({ domain: "example.com", discovery: "best bakery" });
  });

  it("gives new questions unused ids and drops what was cleared", () => {
    const form = configToForm(typed);
    const config = formToConfig({ ...form, discovery: `${form.discovery}\nnew question\n\nnew question`, control: "", city: "", competitors: "Daily Loaf" }, typed);
    expect(config.prompts.map((p: { id: string }) => p.id)).toEqual(["know-us", "best", "d1"]);
    expect(config.location).toEqual({ country: "JP", region: "Kansai", timezone: "Asia/Tokyo" });
    expect(config.competitors).toEqual([{ name: "Daily Loaf" }]);
  });

  it("builds a valid typed panel from an empty form", () => {
    const form = { ...EMPTY_FORM, brand: " Example Bakery ", domain: "example.com", discovery: "best bakery\nfresh bread", brandQuestions: "is Example Bakery good" };
    expect(questionCount(form)).toBe(3);
    const config = readVisibilityConfig(formToConfig(form));
    expect(config.panel?.map((p) => [p.id, p.kind])).toEqual([["d1", "discovery"], ["d2", "discovery"], ["b1", "brand"]]);
  });

  it("splits a competitor line on its last comma only when a site follows", () => {
    expect(parseCompetitor("Mill, Stone & Co, mill.example")).toEqual({ name: "Mill, Stone & Co", domain: "mill.example" });
    expect(parseCompetitor("Mill, Stone & Co")).toEqual({ name: "Mill, Stone & Co" });
    expect(parseCompetitor("パン屋, パン屋.example")).toEqual({ name: "パン屋", domain: "パン屋.example" });
  });

  it("rejects files that are not a config", () => {
    for (const raw of [null, [], "text", {}, { brand: "x" }, { tool: "geocheck", prompts: [] }]) expect(() => configToForm(raw)).toThrow("not-a-config");
  });
});

describe("visibility UI", () => {
  it("has every string in English and Italian, with the same placeholders and no em dashes", () => {
    const { en, it: italian } = VISIBILITY_DICT as Record<"en" | "it", Record<string, string>>;
    expect(Object.keys(italian)).toEqual(Object.keys(en));
    const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(en)) expect(holes(italian[key]), key).toEqual(holes(en[key]));
    expect(JSON.stringify(VISIBILITY_DICT)).not.toContain("\u2014");
  });

  it("uses only strings that exist", () => {
    const { en } = VISIBILITY_DICT as { en: Record<string, string> };
    const files = ["start", "progress", "report"].map((f) => `views/visibility-${f}.js`).concat("views/mode-nav.js", "views/report.js", "app.js");
    const shared = readFileSync(new URL("../web/i18n.js", import.meta.url), "utf8");
    for (const file of files) {
      const source = readFileSync(new URL(`../web/${file}`, import.meta.url), "utf8");
      for (const [, key] of source.matchAll(/"(vis[A-Z]\w+|mode[A-Z]\w+)"/g)) if (key !== "visHeadline" && key !== "visHeadlineNever") expect(en, `${file}: ${key}`).toHaveProperty(key);
      for (const [, key] of source.matchAll(/\bt\(lang, "(\w+)"/g)) expect(key in en || shared.includes(`    ${key}:`), `${file}: ${key}`).toBe(true);
    }
  });

  it("has a mock fixture that matches what the server sends", () => {
    const { run, engines } = JSON.parse(readFileSync(new URL("../web/fixtures/visibility-run.json", import.meta.url), "utf8")) as { run: VisibilityRun; engines: VisibilityEngineInfo[] };
    const report = readVisibilityReport(run.report);
    expect(run.channels).toEqual(JSON.parse(JSON.stringify(channelViews(report))));
    expect(run.trend.at(-1)).toEqual(JSON.parse(JSON.stringify(historyEntry(run.id, run.source, report))));
    expect(new Set(run.trend.map((e) => e.panelHash))).toEqual(new Set([hash(formToConfig(configToForm(run.config), run.config))]));
    expect(Object.keys(engines[0]).sort()).toEqual(["id", "kind", "label", "model", "needs", "ready"]);
  });
});
