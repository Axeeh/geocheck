import { describe, expect, it } from "vitest";
import { BlockedError, runAudit, UnreachableError } from "../src/audit.js";
import { detectBotWall } from "../src/botwall.js";
import { computeDualScore } from "../src/dual-score.js";
import { formatText } from "../src/report/text.js";
import { formatMarkdown } from "../src/report/markdown.js";
import { compareAudits } from "../src/compare.js";
import { toDashboardReport } from "../src/dashboard/report.js";
import { inScope, preferScope, sampleOrder, scopeOf, templateKey } from "../src/sample.js";
import { fakeFetch, page, type Route } from "./helpers.js";
// @ts-expect-error The dashboard's plain ES module has no type declarations.
import { computeHistoryDelta, simulateScoreKind } from "../web/score.js";

const origin = "https://example.com";
const ids = (r: { issues: { id: string }[] }) => r.issues.map((i) => i.id);

/** A bot manager challenge, the way DataDome answers an unknown client. */
const wall: Route = {
  status: 403,
  headers: { "x-datadome": "protected", server: "DataDome" },
  body: "<html><head><title>example.com</title></head><body><p>Please enable JS and disable any ad blocker</p><script>var dd={'rt':'c'}</script><script src=\"https://ct.captcha-delivery.com/c.js\"></script></body></html>",
};

describe("bot protection", () => {
  it("recognizes common bot managers by header or body, and only on challenge statuses", () => {
    expect(detectBotWall({ status: 403, headers: new Headers({ "x-datadome": "protected" }) })).toBe("DataDome");
    expect(detectBotWall({ status: 403, headers: new Headers({ "cf-mitigated": "challenge" }) })).toBe("Cloudflare");
    expect(detectBotWall({ status: 503, body: "<html><head><title>Just a moment...</title></head></html>" })).toBe("Cloudflare");
    expect(detectBotWall({ status: 403, body: "<html><head><title>Access Denied</title></head><body>You don't have permission. Reference #18.abc</body></html>" })).toBe("Akamai");
    expect(detectBotWall({ status: 429 })).toBe("rate limit");
    // A plain 403 or a normal page that mentions a vendor is not a wall.
    expect(detectBotWall({ status: 403, body: "<html><body>Forbidden</body></html>" })).toBeNull();
    expect(detectBotWall({ status: 200, body: "<p>We moved our CDN away from captcha-delivery.com</p>" })).toBeNull();
    // A real outage through a WAF or CDN keeps its vendor headers: that is still the site's own error.
    expect(detectBotWall({ status: 503, headers: new Headers({ "x-iinfo": "12-345-0 0NNN" }), body: "<h1>Maintenance</h1>" })).toBeNull();
    expect(detectBotWall({ status: 503, headers: new Headers({ "x-datadome": "protected" }), body: "<h1>Back soon</h1>" })).toBeNull();
    expect(detectBotWall({ status: 503, body: '<div id="cf-error-details">Error 503 Service Temporarily Unavailable</div>' })).toBeNull();
    expect(detectBotWall({ status: 403, body: "<html><body>Incapsula incident ID: 123</body></html>" })).toBe("Imperva");
  });

  it("reports pages behind a bot wall as not measured instead of broken, and never scores them 100", async () => {
    const r = await runAudit({ url: `${origin}/`, maxPages: 10, fetch: fakeFetch({
      [`${origin}/`]: wall,
      "http://example.com/": wall,
      [`${origin}/robots.txt`]: "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml",
      [`${origin}/sitemap.xml`]: `<urlset>${["a", "b", "c", "d", "e", "f"].map((p) => `<url><loc>${origin}/${p}</loc></url>`).join("")}</urlset>`,
      ...Object.fromEntries(["a", "b", "c", "d", "e", "f"].map((p) => [`${origin}/${p}`, wall])),
    }) });
    expect(r.site.botWall).toBe("DataDome");
    expect(ids(r)).toContain("bot-protection");
    expect(ids(r)).not.toEqual(expect.arrayContaining(["home-status"]));
    expect(ids(r)).not.toContain("http-not-https");
    expect(ids(r)).not.toContain("sitemap-url-error");
    expect(r.issues.find((i) => i.id === "bot-protection")?.severity).toBe("info");
    // It stops after a few identical challenges instead of spending the whole page budget.
    expect(r.pages.length).toBe(3);
    expect(r.pages.every((p) => !p.ok && p.blocked === "DataDome")).toBe(true);
    // On-page and Local were never measured: no score, not a perfect one.
    expect(r.score.categories.onpage).toBeNull();
    expect(r.score.categories.local).toBeNull();
    expect(r.score.categories.crawl).not.toBeNull();
    const { scores } = computeDualScore(r);
    expect(scores.seo.pillars.filter((p) => p.measured === false).map((p) => p.id)).toEqual(["onpage", "technical", "local"]);
    expect(scores.geo.pillars.filter((p) => p.measured === false).map((p) => p.id)).toEqual(["entity", "content", "trust"]);
    expect(formatText(r)).toMatch(/On-page\s+not measured/);
  });
});

describe("bot protection in comparisons and the dashboard", () => {
  it("never confirms a fix or a pass from wall answers", async () => {
    const routes = (sitemapUrl: Route) => fakeFetch({
      [`${origin}/`]: page({ canonical: `${origin}/` }),
      [`${origin}/robots.txt`]: "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml",
      [`${origin}/sitemap.xml`]: `<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/gone</loc></url></urlset>`,
      [`${origin}/gone`]: sitemapUrl,
    });
    const before = await runAudit({ url: `${origin}/`, maxPages: 1, fetch: routes({ status: 404, body: "Not found" }) });
    const after = await runAudit({ url: `${origin}/`, maxPages: 1, fetch: routes(wall) });
    expect(before.issues.map((i) => i.id)).toContain("sitemap-url-error");
    expect(after.site.sitemapStatus.find((s) => s.url.endsWith("/gone"))?.blocked).toBe("DataDome");
    const diff = compareAudits(before, after);
    expect(diff.resolved.map((i) => i.id)).not.toContain("sitemap-url-error");
    expect(diff.unverified.map((i) => i.id)).toContain("sitemap-url-error");
    const outcome = toDashboardReport(after, { id: "x", target: origin, createdAt: "2026-01-01T00:00:00.000Z" } as never)
      .checks.find((p) => p.rule === "sitemap-url-error");
    expect(outcome?.status).toBe("not-measured");
  });

  // Cloudflare can answer a challenge with 200 and cf-mitigated: challenge.
  const challenge: Route = {
    status: 200,
    headers: { "cf-mitigated": "challenge" },
    body: "<!doctype html><html><head><title>Just a moment...</title></head><body><script src=\"/cdn-cgi/challenge-platform/h/b/orchestrate/jsch/v1\"></script></body></html>",
  };
  const meta = { id: "x", target: origin, createdAt: "2026-01-01T00:00:00.000Z" } as never;

  it("stops with BlockedError, not a score, when a wall answers everything", async () => {
    const all = fakeFetch({
      [`${origin}/`]: challenge, "https://www.example.com/": challenge,
      [`${origin}/robots.txt`]: challenge, [`${origin}/llms.txt`]: challenge, [`${origin}/sitemap.xml`]: challenge,
    });
    await expect(runAudit({ url: `${origin}/`, fetch: all })).rejects.toBeInstanceOf(BlockedError);
    // Still an UnreachableError, so the CLI exits 2 and the dashboard shows "unreachable".
    await expect(runAudit({ url: `${origin}/`, fetch: all })).rejects.toBeInstanceOf(UnreachableError);
  });

  it("keeps a partial report when a wall hides the pages but the sitemap could be read", async () => {
    const r = await runAudit({ url: `${origin}/`, maxPages: 1, fetch: fakeFetch({
      [`${origin}/`]: challenge, "https://www.example.com/": challenge,
      [`${origin}/robots.txt`]: { status: 503, body: "busy" },
      [`${origin}/llms.txt`]: "# Example\n\n> A synthetic site.\n\n- [About](https://example.com/about)",
      [`${origin}/sitemap.xml`]: `<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/about</loc></url></urlset>`,
      [`${origin}/about`]: challenge,
    }) });
    // What was read stays in the report.
    expect(r.site.sitemap.count).toBe(2);
    expect(r.site.llmsTxt.present).toBe(true);
    // SEO rests on the sitemap; GEO has no access, entity, content or trust evidence, and
    // llms.txt alone is not a GEO score: not measured, never 0.
    expect(typeof r.scores?.seo).toBe("number");
    expect(r.scores?.geo).toBeNull();
    const report = toDashboardReport(r, meta);
    expect(report.scores.geo.value).toBeNull();
    expect(report.scores.geo.band).toBe("unmeasured");
    expect(report.scores.geo.pillars.every((p) => p.measured === false)).toBe(true);
    expect(report.scores.seo.pillars.find((p) => p.id === "crawl")?.measured).toBeUndefined();
    // The dashboard recomputes the same: no number, and no delta against an older run.
    const sim = simulateScoreKind(report, "geo", new Set());
    expect(sim.simulatedValue).toBeNull();
    expect(sim.simulatedBand).toBe("unmeasured");
    const older = { id: "old", target: origin, createdAt: "2025-01-01T00:00:00.000Z", seo: 50, geo: 40, findings: 1 };
    expect(computeHistoryDelta(report, [older]).geoDelta).toBeNull();
    expect(r.score.categories.crawl).not.toBeNull();
    expect(r.score.categories.ai).toBeNull();
    expect(formatText(r)).toMatch(/GEO not measured/);
    expect(formatMarkdown(r)).toMatch(/GEO not measured/);
  });

  it("still stops when a wall leaves only llms.txt readable", async () => {
    await expect(runAudit({ url: `${origin}/`, fetch: fakeFetch({
      [`${origin}/`]: challenge, "https://www.example.com/": challenge,
      [`${origin}/robots.txt`]: challenge, [`${origin}/sitemap.xml`]: challenge,
      [`${origin}/llms.txt`]: "# Example\n\n> A synthetic site.",
    }) })).rejects.toBeInstanceOf(BlockedError);
  });

  it("treats a 200 challenge as not measured on the home page, alternate host, llms.txt and sitemap", async () => {
    const r = await runAudit({ url: `${origin}/`, fetch: fakeFetch({
      [`${origin}/`]: challenge,
      "http://example.com/": { status: 301, headers: { location: `${origin}/` } },
      "https://www.example.com/": challenge,
      [`${origin}/robots.txt`]: "User-agent: *\nAllow: /",
      [`${origin}/llms.txt`]: challenge,
      [`${origin}/sitemap.xml`]: challenge,
    }) });
    const found = ids(r);
    expect(found).toContain("bot-protection");
    expect(r.site.home.blocked).toBe("Cloudflare");
    expect(r.pages.every((p) => !p.ok)).toBe(true);
    // Not a second copy of the site, not a missing llms.txt or sitemap.
    expect(found).not.toContain("duplicate-host");
    expect(found).not.toContain("llms-txt-missing");
    expect(found).not.toContain("sitemap-missing");
    const report = toDashboardReport(r, meta);
    for (const rule of ["home-status", "duplicate-host", "llms-txt-missing"]) {
      expect(report.checks.find((c) => c.rule === rule)?.status, rule).toBe("not-measured");
    }
    // The optional-signals pillar measured nothing, so it is left out, not scored 100.
    expect(report.scores.geo.pillars.find((p) => p.id === "signals")?.measured).toBe(false);
    expect(formatText(r)).toMatch(/llms\.txt not measured/);
    expect(formatMarkdown(r)).toMatch(/llms\.txt: not measured/);
  });

  it("treats a challenge on robots.txt as unknown rules, never a missing file", async () => {
    const r = await runAudit({ url: `${origin}/`, fetch: fakeFetch({
      [`${origin}/`]: page({ canonical: `${origin}/` }),
      [`${origin}/robots.txt`]: challenge,
    }) });
    const found = ids(r);
    expect(found).not.toContain("robots-missing");
    expect(r.site.robots.blocked).toBe("Cloudflare");
    expect(r.site.bots.every((b) => b.status === "unknown")).toBe(true);
    expect(r.issues.find((i) => i.id === "robots-unavailable")?.severity).toBe("info");
    expect(toDashboardReport(r, meta).checks.find((c) => c.rule === "robots-missing")?.status).toBe("not-measured");
  });
});

describe("sampling", () => {
  it("stays under the requested path", () => {
    expect(scopeOf(new URL("https://example.com/"))).toBe("/");
    expect(scopeOf(new URL("https://example.com/it/it/"))).toBe("/it/it/");
    expect(scopeOf(new URL("https://example.com/blog/post.html"))).toBe("/blog/");
    expect(inScope("https://example.com/it/it/p/chair/", origin, "/it/it/")).toBe(true);
    expect(inScope("https://example.com/ee/et/p/chair/", origin, "/it/it/")).toBe(false);
    expect(inScope("https://example.com/it/it", origin, "/it/it/")).toBe(true);
    expect(inScope("https://other.example/it/it/", origin, "/it/it/")).toBe(false);
  });

  it("groups URLs by section and template, folding dates and ids, in any script", () => {
    expect(templateKey("https://example.com/2026/12/09/some-story/")).toBe(templateKey("https://example.com/2025/01/31/another/"));
    expect(templateKey("https://example.com/tag/football")).not.toBe(templateKey("https://example.com/2026/12/09/story/"));
    expect(templateKey("https://example.com/%D0%BD%D0%BE%D0%B2%D0%BE%D1%81%D1%82%D0%B8/a")).toBe(templateKey("https://example.com/%D0%BD%D0%BE%D0%B2%D0%BE%D1%81%D1%82%D0%B8/b"));
  });

  it("takes one URL per template in turn instead of the first entries", () => {
    const tags = ["a", "b", "c", "d"].map((t) => `${origin}/tag/${t}`);
    const stories = ["x", "y"].map((s) => `${origin}/2026/12/09/${s}/`);
    const order = sampleOrder([...tags, ...stories, `${origin}/about`]);
    expect(order.slice(0, 3)).toEqual([tags[0], stories[0], `${origin}/about`]);
    expect(order).toHaveLength(7);
    expect(new Set(order).size).toBe(7);
  });

  it("audits a sample spread across the site and limited to the requested section", async () => {
    const sitemap = [
      ...["a", "b", "c", "d", "e"].map((t) => `${origin}/it/tag/${t}`),
      `${origin}/it/2026/12/09/story/`,
      `${origin}/de/2026/12/09/geschichte/`,
    ];
    const r = await runAudit({ url: `${origin}/it/`, maxPages: 3, fetch: fakeFetch({
      [`${origin}/it/`]: page({ canonical: `${origin}/it/` }),
      [`${origin}/robots.txt`]: "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml",
      [`${origin}/sitemap.xml`]: `<urlset>${sitemap.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`,
      ...Object.fromEntries(sitemap.map((u) => [u, page({ canonical: u })])),
    }) });
    const audited = r.pages.map((p) => new URL(p.url).pathname);
    expect(audited).toEqual(["/it/", "/it/tag/a", "/it/2026/12/09/story/"]);
  });

  it("reads the nested sitemaps of the requested section first", async () => {
    const files = ["prod-et-EE_1.xml", "prod-fr-FR_1.xml", "prod-it-IT_1.xml"].map((f) => `${origin}/sitemaps/${f}`);
    expect(preferScope(files, "/it/it/")).toEqual([files[2], files[0], files[1]]);
    expect(preferScope(files, "/")).toEqual(files);
    // Every scope segment must be there: "it" alone does not match /it/it/ twice.
    expect(preferScope([`${origin}/sitemaps/it.xml`, files[2]], "/it/it/")[0]).toBe(files[2]);
  });

  it("does not follow links that robots.txt keeps search engines out of", async () => {
    const r = await runAudit({ url: `${origin}/`, fetch: fakeFetch({
      [`${origin}/`]: page({ canonical: `${origin}/`, body: '<a href="/cart/">Cart</a><a href="/guide">Guide</a>' }),
      [`${origin}/robots.txt`]: "User-agent: *\nDisallow: */cart/",
      [`${origin}/cart/`]: page({ canonical: `${origin}/cart/` }),
      [`${origin}/guide`]: page({ canonical: `${origin}/guide` }),
    }) });
    expect(r.pages.map((p) => new URL(p.url).pathname)).toEqual(["/", "/guide"]);
  });

  it("skips query variants of an audited page that declare the same canonical", async () => {
    const product = `${origin}/p/gift-card`;
    const variants = [25, 50, 100].map((n) => `${product}?size=${n}`);
    const r = await runAudit({ url: `${origin}/`, fetch: fakeFetch({
      [`${origin}/`]: page({ canonical: `${origin}/`, body: variants.map((v) => `<a href="${v}">Card</a>`).join("") }),
      ...Object.fromEntries(variants.map((v) => [v, page({ canonical: product })])),
    }) });
    expect(r.pages.map((p) => p.url)).toEqual([`${origin}/`, variants[0]]);
    expect(r.site.coverage?.consolidated).toBe(2);
  });
});

describe("score spread", () => {
  it("charges a problem on every audited page more than the same problem on one page", () => {
    const pages = ["/", "/a", "/b", "/c"].map((path) => ({ ok: true as const, url: `${origin}${path}` }));
    const issue = (where: string) => ({ id: "js-rendered-content", severity: "high" as const, category: "ai" as const, scope: "page" as const, message: "x", where });
    const one = computeDualScore({ pages: pages as never, issues: [issue("/")] }).scores.geo.value;
    const all = computeDualScore({ pages: pages as never, issues: ["/", "/a", "/b", "/c"].map(issue) }).scores.geo.value;
    // Access weighs 35%: 30 * (0.5 + 1.5 * 1/4) = 26.25 points, then 30 * 2 = 60 points.
    expect(one).toBe(91);
    expect(all).toBe(79);
  });
});
