import { describe, expect, it } from "vitest";
import { runAudit } from "../src/audit.js";
import { computeDualScore } from "../src/dual-score.js";
import type { Issue, PageResult } from "../src/types.js";
import { fakeFetch, page } from "./helpers.js";

const finding = (id: string, where?: string): Issue => ({
  id, severity: "info", category: "ai", scope: where ? "page" : "site", message: id, where,
});

/** One readable page, so page-measured pillars count. */
const onePage = [{ ok: true, url: "https://example.com/" } as PageResult];

describe("dual scores", () => {
  it("uses only the configured rule impact, even for informational findings", () => {
    const empty = computeDualScore({ issues: [], pages: onePage });
    const result = computeDualScore({ pages: onePage, issues: [
      finding("no-answer-blocks"), finding("no-question-headings"), finding("ai-training-blocked:GPTBot"),
      finding("user-fetch-restricted:ChatGPT-User"), finding("page-noindex", "/private"),
    ] });
    expect(result.scores.seo.value!).toBe(empty.scores.seo.value!);
    expect(result.scores.geo.value!).toBeLessThan(empty.scores.geo.value!);
    expect(result.findings.filter((f) => Object.keys(f.impact).length).map((f) => f.key).sort())
      .toEqual(["no-answer-blocks", "no-question-headings"]);
  });

  it("scales page penalties by distinct measured pages and uses full weight in page scores", async () => {
    const url = "https://example.com/";
    const { pages } = await runAudit({ url, fetch: fakeFetch({
      [url]: page({ body: '<a href="/about">About</a><a href="/gone">Gone</a>' }),
      [url + "about"]: page({ canonical: url + "about" }),
    }) });
    const result = computeDualScore({
      pages, issues: [finding("title-missing", "/"), finding("title-missing", "/"), finding("no-answer-blocks")],
    });
    // One of two pages: 20 * (0.5 + 1.5 * 1/2).
    expect(result.findings.find((f) => f.key === "title-missing")?.impact.seo?.penalty).toBe(25);
    expect(result.perPage.get("/")).toEqual({ seo: 94, geo: 100 });
    expect(result.perPage.get("/about")).toEqual({ seo: 100, geo: 100 });
    expect(result.perPage.has("/gone")).toBe(false);
  });

  it("applies clamping to the fractional gain", () => {
    // Three pages, so nosnippet on one of them costs exactly its weight: 22 * (0.5 + 1.5 / 3).
    const pages = ["/", "/a", "/b"].map((path) => ({ ok: true, url: `https://example.com${path}` }) as PageResult);
    const result = computeDualScore({ pages, issues: [
      finding("home-status"), finding("ai-bot-blocked:OAI-SearchBot"),
      finding("ai-bot-blocked:PerplexityBot"), finding("ai-bot-blocked:Claude-SearchBot"), finding("nosnippet", "/"),
    ] });
    expect(result.scores.geo.pillars.find((p) => p.id === "access")?.score).toBe(0);
    expect(result.findings.find((f) => f.key === "nosnippet")?.impact.geo?.gain).toBe(0);
    expect(result.findings.find((f) => f.key === "home-status")?.impact.geo?.gain).toBe(1.1);
  });
});
