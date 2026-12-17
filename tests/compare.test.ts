import { beforeAll, describe, expect, it } from "vitest";
import { compareAudits, readBaseline } from "../src/compare.js";
import { runAudit } from "../src/audit.js";
import { fakeFetch, page } from "./helpers.js";
import type { AuditResult, Issue } from "../src/types.js";

let base: AuditResult;
beforeAll(async () => { base = await runAudit({ url: "http://localhost:4321", fetch: fakeFetch({ "http://localhost:4321/": page({ canonical: "http://localhost:4321/" }) }) }); });
const finding = (overrides: Partial<Issue> = {}): Issue => ({ id: "title-missing", severity: "high", scope: "page", category: "onpage", where: "/", message: "No title", ...overrides });
const result = (issues: Issue[] = []): AuditResult => ({ ...structuredClone(base), issues });

describe("audit comparisons", () => {
  it("identifies new, resolved, changed, and unchanged measurements", () => {
    const before = result([finding(), finding({ id: "description-missing", severity: "medium" }), finding({ id: "title-short", severity: "low", message: "Title is 10 chars" })]);
    const after = result([finding({ id: "h1-missing" }), finding({ id: "description-missing", severity: "medium" }), finding({ id: "title-short", severity: "low", message: "Title is 12 chars" })]);
    after.score.overall = before.score.overall + 2;
    const diff = compareAudits(before, after);
    expect(diff.added.map((i) => i.id)).toEqual(["h1-missing"]);
    expect(diff.resolved.map((i) => i.id)).toEqual(["title-missing"]);
    expect(diff.unchanged.map((i) => i.id)).toEqual(["description-missing"]);
    expect(diff.changed[0].after.message).toBe("Title is 12 chars");
    expect(diff.scoreDelta.overall).toBe(2);
  });
  it("does not call a missing or unreadable page fixed", () => {
    const before = result([finding()]);
    const after = result();
    after.pages = [{ ok: false, status: 503, url: before.pages[0].url }];
    const diff = compareAudits(before, after);
    expect(diff.resolved).toHaveLength(0);
    expect(diff.unverified).toHaveLength(1);
    expect(diff.warnings.length).toBeGreaterThan(0);
  });
  it("keeps site-wide findings unverified when coverage shrinks", () => {
    const before = result([finding({ scope: "site", where: "all pages", id: "entity-split" })]);
    const after = result();
    after.site.coverage!.truncated = true;
    expect(compareAudits(before, after).unverified).toHaveLength(1);
  });
  it("keeps unavailable robots, canonical, and optional PageSpeed measurements unverified", () => {
    const before = result([finding({ id: "canonical-target-error" }), finding({ id: "pagespeed-poor", scope: "site", where: "home" }), finding({ id: "search-bot-blocked", scope: "site", where: "robots.txt" })]);
    const after = result([finding({ id: "canonical-target-unverified", severity: "info" })]);
    after.site.bots[0].status = "unknown";
    expect(compareAudits(before, after).unverified).toHaveLength(3);
  });
  it("keeps a phone-mismatch unverified when today's matching clears the baseline's own numbers", () => {
    const mismatch = finding({ id: "phone-mismatch", severity: "medium", category: "local", scope: "site", where: "NAP", message: "Phone in JSON-LD differs" });
    const stale = result([mismatch]);
    // An older engine kept the trunk 0 after +44 and did not match national with international forms.
    stale.site.nap = { ...stale.site.nap, phonesInLinks: ["+4402079460000", "02079460000"], phonesInJsonLd: ["+442079460000"] };
    const diff = compareAudits(stale, result());
    expect(diff.resolved).toHaveLength(0);
    expect(diff.unverified.map((i) => i.id)).toEqual(["phone-mismatch"]);

    const real = result([mismatch]);
    real.site.nap = { ...real.site.nap, phonesInLinks: ["02079460000"], phonesInJsonLd: ["+442079460001"] };
    expect(compareAudits(real, result()).resolved.map((i) => i.id)).toEqual(["phone-mismatch"]);

    const partial = result([mismatch]);
    partial.site.nap = { phonesInLinks: ["02079460000"] } as unknown as AuditResult["site"]["nap"];
    expect(compareAudits(partial, result()).unverified.map((i) => i.id)).toEqual(["phone-mismatch"]);
  });
  it("does not discard findings that share a stable id and location", () => {
    const google = finding({ id: "search-bot-blocked", scope: "site", where: "robots.txt", message: "Googlebot is blocked" });
    const bing = { ...google, message: "Bingbot is blocked" };
    const diff = compareAudits(result([google, bing]), result([bing]));
    expect(diff.unchanged).toEqual([bing]);
    expect(diff.resolved).toEqual([google]);
    const swapped = compareAudits(result([google]), result([bing]));
    expect(swapped.added).toEqual([bing]);
    expect(swapped.changed).toHaveLength(0);
  });
  it("rejects comparisons of different origins", () => {
    const other = result();
    other.site.start = "https://other.example/";
    expect(() => compareAudits(base, other)).toThrow("different origins");
  });
  it("reads old reports without coverage fields and rejects malformed baselines", () => {
    const old = result();
    delete old.site.coverage;
    expect(readBaseline(JSON.parse(JSON.stringify(old))).site.start).toBe(base.site.start);
    expect(() => readBaseline({})).toThrow("JSON audit report");
    expect(() => readBaseline({ ...base, score: { overall: 999, categories: {} } })).toThrow();
    expect(() => readBaseline({ ...base, issues: [{ id: "bad" }] })).toThrow();
  });
});
