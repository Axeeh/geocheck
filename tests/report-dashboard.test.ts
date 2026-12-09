import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ADVICE } from "../src/advice.js";
import { readBaseline } from "../src/compare.js";
import { runAudit, toDashboardReport } from "../src/index.js";
import { fakeFetch, page } from "./helpers.js";
// @ts-expect-error The dashboard's plain ES module has no type declarations.
import { simulateScoreKind } from "../web/score.js";

const target = "https://example.com/";
const meta = { id: "example-bakery", target, targetKind: "url", createdAt: "2026-12-04T10:00:00.000Z", durationMs: 312 } as const;
const fixtureUrl = new URL("../web/fixtures/real-report.json", import.meta.url);
const redirect = { status: 301, headers: { location: target } };
const paragraph = "We shape our sourdough by hand and leave it to rise overnight before baking it early in the morning. ".repeat(9);

async function exampleReport({ localBusiness = true }: { localBusiness?: boolean } = {}) {
  const contactType = localBusiness ? "Bakery" : "Organization";
  const audit = await runAudit({ url: target, fetch: fakeFetch({
    "http://example.com/": redirect,
    "https://www.example.com/": redirect,
    [target]: page({ body: '<img src="/bread.jpg"><img src="/pastries.jpg"><a href="/about">About</a><a href="/menu">Menu</a><a href="/contact">Contact</a><a href="/old-offer">Past offer</a>' }),
    [target + "robots.txt"]: "User-agent: *\nAllow: /\n\nUser-agent: PerplexityBot\nDisallow: /\n\nUser-agent: GPTBot\nDisallow: /",
    [target + "about"]: page({ canonical: target + "about", body: `<h2>Our bakery</h2><p>${paragraph}</p><ul><li>Sourdough</li><li>Focaccia</li></ul>` }),
    [target + "menu"]: '<html lang="en"><head><title>Menu | Example Bakery</title><link rel="canonical" href="https://example.com/menu"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main><h1>Menu</h1><p>Our menu changes with the seasons.</p>' + "<script></script>".repeat(6) + "</main></body></html>",
    [target + "contact"]: page({
      canonical: target + "contact", title: "Contact | Example Bakery", description: null,
      head: `<script type="application/ld+json">{"@context":"https://schema.org","@type":"${contactType}","@id":"https://example.com/#bakery","telephone":"+390123456780"}</script>`,
    }),
  }) });
  return toDashboardReport(audit, meta);
}

describe("dashboard report", () => {
  it("has bilingual finding and passed advice for all documented rules", () => {
    const docs = readFileSync(new URL("../docs/checks.md", import.meta.url), "utf8");
    const ruleRows = docs.split("\n").filter((line) => line.startsWith("| `"));
    const ruleIds = ruleRows.flatMap((line) => [...line.split("|")[1].matchAll(/`([a-z0-9-]+)(?::<bot>)?`/g)].map((hit) => hit[1]));
    expect(Object.keys(ADVICE).sort()).toEqual([...new Set(ruleIds)].sort());
    for (const advice of Object.values(ADVICE)) {
      for (const value of [advice.title, advice.why, advice.passedTitle, ...advice.how]) {
        expect(value.en).toBeTruthy();
        expect(value.it).toBeTruthy();
      }
    }
  });

  it("has the dashboard shape, groups findings and writes the generated fixture on request", async () => {
    const report = await exampleReport();
    expect(report.version).toBe(1);
    expect(report.findings.find((f) => f.key === "description-missing")).toMatchObject({
      rule: "description-missing", where: ["/menu", "/contact"], messages: ["No meta description", "No meta description"],
    });
    expect(report.findings.find((f) => f.key === "ai-bot-blocked:PerplexityBot")?.snippet?.code).toContain("PerplexityBot");
    expect(report.pages.find((p) => p.path === "/about")?.findings).toContain("title-duplicate");
    expect(report.pages.find((p) => p.path === "/old-offer")).toMatchObject({ ok: false, seo: null, geo: null, status: 404 });
    expect(report.checks).toContainEqual(expect.objectContaining({ rule: "pagespeed", status: "not-measured" }));
    expect(report.checks).toContainEqual(expect.objectContaining({ rule: "ai-bot-blocked:OAI-SearchBot", status: "passed" }));
    expect(readBaseline(JSON.parse(JSON.stringify(report.audit))).scores).toEqual({ seo: report.scores.seo.value, geo: report.scores.geo.value });
    if (process.env.UPDATE_FIXTURE === "1") {
      report.audit.site.date = meta.createdAt.slice(0, 10);
      report.audit.site.home.ms = 42;
      for (const p of report.audit.pages) if (p.ok) p.ms = 42;
      writeFileSync(fixtureUrl, JSON.stringify(report, null, 2) + "\n");
    }
  });

  it("recomputes each pillar and overall exactly from the serialized finding impacts", async () => {
    // Example bakery (every pillar measured) and the same site without its local-business
    // markup, where Local is left out and the other SEO weights are rescaled.
    for (const report of [await exampleReport(), await exampleReport({ localBusiness: false })]) {
      const { scores, findings } = JSON.parse(JSON.stringify(report)) as typeof report;
      for (const kind of ["seo", "geo"] as const) {
        const { pillars, value } = scores[kind];
        expect(pillars.reduce((sum, p) => sum + p.weight, 0)).toBeCloseTo(1);
        let weighted = 0;
        let weight = 0;
        for (const pillar of pillars) {
          const penalty = findings.reduce((total, f) => {
            const impact = f.impact[kind];
            return total + (impact?.pillar === pillar.id ? impact.penalty : 0);
          }, 0);
          const score = Math.max(0, Math.round(100 - penalty));
          expect(score).toBe(pillar.score);
          if (pillar.measured === false) continue;
          weighted += score * pillar.weight;
          weight += pillar.weight;
        }
        expect(Math.round(weighted / weight)).toBe(value);
        // The dashboard's live recompute gives the same value with nothing ticked as fixed.
        expect(simulateScoreKind({ scores, findings }, kind, new Set()).simulatedValue).toBe(value);
      }
    }
    const nonLocal = await exampleReport({ localBusiness: false });
    expect(nonLocal.scores.seo.pillars.find((p) => p.id === "local")?.measured).toBe(false);
    expect(nonLocal.scores.seo.pillars.filter((p) => p.measured === false)).toHaveLength(1);
  });

  it("distinguishes unavailable checks from passes on a local site", async () => {
    const url = "http://localhost:4321/";
    const audit = await runAudit({ url, pageSpeed: true, fetch: fakeFetch({
      [url]: page(), [url + "robots.txt"]: { status: 503 }, [url + "llms.txt"]: { status: 429 }, [url + "sitemap.xml"]: { status: 503 },
    }) });
    const report = toDashboardReport(audit, { ...meta, target: url });
    for (const rule of ["http-not-https", "redirect-chain", "duplicate-host", "pagespeed", "canonical-foreign", "sitemap-foreign-urls",
      "search-bot-blocked", "ai-bot-blocked:OAI-SearchBot", "page-bot-blocked:Googlebot", "llms-txt-missing", "sitemap-missing", "no-author"]) {
      expect(report.checks.find((check) => check.rule === rule)).toMatchObject({ status: "not-measured", note: expect.any(String) });
      expect(report.findings.find((finding) => finding.key === rule)).toBeUndefined();
    }
    expect(report.notes.some((note) => /local address/.test(note.en))).toBe(true);
  });
});
