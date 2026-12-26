import { describe, expect, it } from "vitest";
import { runAudit } from "../src/audit.js";
import { compareAudits } from "../src/compare.js";
import { toDashboardReport } from "../src/dashboard/report.js";
import { hreflangFromHead, hreflangFromHeader, hreflangFromSitemap, hreflangProblem, urlKey } from "../src/hreflang.js";
import { fakeFetch, page, type Route } from "./helpers.js";

const O = "https://example.com";
const alt = (map: Record<string, string>) => Object.entries(map).map(([code, href]) => `<link rel="alternate" hreflang="${code}" href="${href}">`).join("\n");
const version = (path: string, lang: string, head: string, canonical = O + path) =>
  page({ title: `Bread baked every morning ${path}`, description: `Sourdough bread and pastries for ${path}, baked every morning with flour from local mills and long, slow rising times.`, canonical, head }).replace('<html lang="en">', `<html lang="${lang}">`);
const PAIR = alt({ en: `${O}/en/`, it: `${O}/it/`, "x-default": `${O}/` });
const good = (): Record<string, Route | string> => ({
  [`${O}/`]: version("/", "en", PAIR),
  [`${O}/en/`]: version("/en/", "en", PAIR),
  [`${O}/it/`]: version("/it/", "it", PAIR),
  [`${O}/robots.txt`]: `User-agent: *\nAllow: /\nSitemap: ${O}/sitemap.xml`,
  [`${O}/sitemap.xml`]: `<urlset>${["/", "/en/", "/it/"].map((p) => `<url><loc>${O}${p}</loc></url>`).join("")}</urlset>`,
});
const audit = (routes: Record<string, Route | string>, options = {}) => runAudit({ url: `${O}/`, fetch: fakeFetch(routes), ...options });
const hreflang = (r: Awaited<ReturnType<typeof audit>>) => r.issues.filter((i) => i.id.startsWith("hreflang-")).map((i) => `${i.id} ${i.where}`).sort();
const dashboardStatus = (r: Awaited<ReturnType<typeof audit>>, rule: string) =>
  toDashboardReport(r, { id: "x", target: O, targetKind: "url", createdAt: "2026-12-21T00:00:00Z", durationMs: 1 }).checks.find((c) => c.rule === rule)?.status;

describe("hreflang values", () => {
  it("accepts what Google documents", () => {
    for (const ok of ["en", "en-GB", "EN-gb", "x-default", "X-Default", "zh-Hant", "zh-hant", "ZH-HANS-US", "pt-BR", "ar", "ja", "he", "iw", " de-CH "]) expect(hreflangProblem(ok), ok).toBeNull();
  });
  it("rejects the rest, with a suggestion when there is an obvious one", () => {
    expect(hreflangProblem("en-UK")).toContain('use "en-GB"');
    expect(hreflangProblem("en_US")).toContain('use "en-US"');
    expect(hreflangProblem("eng")).toContain('use "en"');
    expect(hreflangProblem("zh-Hnat")).toContain("script code");
    for (const bad of ["", "es-419", "en-EU", "jp", "english", "en-", "default", "日本語", "fil"]) expect(hreflangProblem(bad), bad).toBeTruthy();
    expect(hreflangProblem("jp")).not.toContain("use");
  });
});

describe("reading annotations", () => {
  it("reads the head, without comments and feeds", () => {
    expect(hreflangFromHead(`<head><!-- <link rel="alternate" hreflang="fr" href="/fr/"> -->
      <link rel="alternate" type="application/rss+xml" hreflang="en" href="/feed"><link rel="stylesheet" hreflang="en" href="/x.css">
      <LINK HREFLANG='it' rel='alternate' href='/it/?a=1&amp;b=2'></head>`)).toEqual([{ hreflang: "it", href: "/it/?a=1&b=2", source: "html" }]);
  });
  it("reads the Link header", () => {
    expect(hreflangFromHeader(`<${O}/a,b>; rel="alternate"; hreflang="en", <${O}/style.css>; rel=preload; as=style, <${O}/it>;rel=alternate;hreflang=it`)).toEqual([
      { hreflang: "en", href: `${O}/a,b`, source: "header" }, { hreflang: "it", href: `${O}/it`, source: "header" },
    ]);
    expect(hreflangFromHeader(null)).toEqual([]);
  });
  it("reads the sitemap, whatever the namespace prefix", () => {
    const map = hreflangFromSitemap(`<urlset><url><loc>${O}/a</loc><xhtml:link rel="alternate" hreflang="it" href="${O}/it/a"/></url><url><loc>${O}/b</loc></url></urlset>`, (s) => s);
    expect([...map]).toEqual([[`${O}/a`, [{ hreflang: "it", href: `${O}/it/a`, source: "sitemap" }]]]);
  });
  it("compares addresses across encodings and international domains", () => {
    expect(urlKey("https://例え.example/日本/")).toBe(urlKey("https://xn--r8jz45g.example/%E6%97%A5%E6%9C%AC#top"));
    expect(urlKey(`${O}/it/index.html`)).toBe(urlKey(`${O}/it/`));
    expect(urlKey(`${O}/?l=it`)).not.toBe(urlKey(`${O}/?l=en`));
  });
});

describe("hreflang audit", () => {
  it("finds nothing on a correct site, from any of the three sources", async () => {
    const inHead = await audit(good());
    expect(hreflang(inHead)).toEqual([]);
    expect(inHead.site.hreflang).toEqual({ annotated: 3, checked: 3, unverified: [], sitemapComplete: true });

    const links = `<xhtml:link rel="alternate" hreflang="en" href="${O}/en/"/><xhtml:link rel="alternate" hreflang="it" href="${O}/it/"/><xhtml:link rel="alternate" hreflang="x-default" href="${O}/"/>`;
    const plain = { [`${O}/`]: version("/", "en", ""), [`${O}/en/`]: version("/en/", "en", ""), [`${O}/it/`]: version("/it/", "it", "") };
    expect(hreflang(await audit({ ...good(), ...plain, [`${O}/sitemap.xml`]: `<urlset>${["/", "/en/", "/it/"].map((p) => `<url><loc>${O}${p}</loc>${links}</url>`).join("")}</urlset>` }))).toEqual([]);

    const link = `<${O}/en/>; rel="alternate"; hreflang="en", <${O}/it/>; rel="alternate"; hreflang="it", <${O}/>; rel="alternate"; hreflang="x-default"`;
    expect(hreflang(await audit({ ...good(), ...Object.fromEntries(Object.entries(plain).map(([u, body]) => [u, { body, headers: { link } }])) }))).toEqual([]);
  });
  it("reports codes, URLs, conflicts and a missing self link", async () => {
    const r = await audit({ ...good(), [`${O}/en/`]: version("/en/", "en", alt({ "en-UK": "/en/", it: `${O}/it/`, "x-default": `${O}/` }) + alt({ it: `${O}/it-old/` })),
      [`${O}/it/`]: version("/it/", "it", alt({ en: `${O}/en/`, "x-default": `${O}/` })) });
    expect(hreflang(r)).toEqual(expect.arrayContaining(["hreflang-conflict /en/", "hreflang-invalid-code /en/", "hreflang-invalid-url /en/", "hreflang-self-missing /it/"]));
  });
  it("reports a version that does not link back, also when it was fetched only for this", async () => {
    const routes = { ...good(), [`${O}/it/`]: version("/it/", "it", alt({ it: `${O}/it/` })) };
    expect(hreflang(await audit(routes))).toEqual(["hreflang-no-return /", "hreflang-no-return /en/"]);
    const one = await audit(routes, { maxPages: 1 });
    expect(hreflang(one)).toEqual(["hreflang-no-return /"]);
    expect(one.pages).toHaveLength(1);
  });
  it("reports versions that fail, redirect or have noindex, and lets x-default redirect", async () => {
    const set = alt({ en: `${O}/`, it: `${O}/gone/`, fr: `${O}/old-fr/`, de: `${O}/de/`, "x-default": `${O}/pick/` });
    const r = await audit({ ...good(), [`${O}/`]: version("/", "en", set),
      [`${O}/old-fr/`]: { status: 301, headers: { location: `${O}/fr/` } }, [`${O}/fr/`]: version("/fr/", "fr", set),
      [`${O}/de/`]: version("/de/", "de", set + '<meta name="robots" content="noindex">'), [`${O}/pick/`]: { status: 302, headers: { location: `${O}/en/` } } }, { maxPages: 1 });
    expect(hreflang(r)).toEqual(["hreflang-target-error /", "hreflang-target-noindex /", "hreflang-target-redirect /"]);
    expect(r.issues.find((i) => i.id === "hreflang-target-redirect")?.message).not.toContain("x-default");
  });
  it("checks a slashless URL even when the version with a slash was already crawled", async () => {
    const set = alt({ en: `${O}/`, "x-default": `${O}/it`, it: `${O}/it` });
    const routes = { ...good(), [`${O}/`]: version("/", "en", set) };
    const redirect = await audit({ ...routes, [`${O}/it`]: { status: 301, headers: { location: "/it/" } } });
    expect(hreflang(redirect)).toContain("hreflang-target-redirect /");
    const missing = await audit({ ...routes, [`${O}/it`]: { status: 404 } });
    expect(hreflang(missing)).toContain("hreflang-target-error /");
    expect(hreflang(missing)).not.toContain("hreflang-target-error /en/");
  });
  it("reports a canonical to another language and a wrong html lang", async () => {
    const r = await audit({ ...good(), [`${O}/it/`]: version("/it/", "en", PAIR, `${O}/en/`) });
    expect(hreflang(r)).toEqual(["hreflang-canonical-conflict /it/", "hreflang-lang-mismatch /it/"]);
  });
  it("reports a language mismatch when hreflang includes a script", async () => {
    const r = await audit({ ...good(), [`${O}/`]: version("/", "en", alt({ "zh-Hant": `${O}/` })) }, { maxPages: 1 });
    expect(hreflang(r)).toEqual(["hreflang-lang-mismatch /"]);
  });
  it("treats nb and no as the same language", async () => {
    const set = alt({ no: `${O}/`, en: `${O}/en/` });
    expect(hreflang(await audit({ ...good(), [`${O}/`]: version("/", "nb-NO", set), [`${O}/en/`]: version("/en/", "en", set) }, { maxPages: 1 }))).toEqual([]);
  });
  it("does not judge versions it could not read", async () => {
    const set = alt({ en: `${O}/`, it: `${O}/it/`, de: "https://example.org/de/", fr: `${O}/fr/` });
    const r = await audit({ ...good(), [`${O}/`]: version("/", "en", set), [`${O}/it/`]: { status: 429, body: "slow down" },
      [`${O}/fr/`]: version("/fr/", "fr", ""), [`${O}/robots.txt`]: `User-agent: *\nDisallow: /fr/\nSitemap: ${O}/sitemap.xml` }, { maxPages: 1 });
    expect(hreflang(r)).toEqual([]);
    expect(r.site.hreflang).toEqual({ annotated: 1, checked: 0, unverified: ["/"], sitemapComplete: true });
    expect(dashboardStatus(r, "hreflang-no-return")).toBe("not-measured");
  });
  it("marks cross-origin targets unverified even when same-origin versions checked out", async () => {
    const r = await audit({ ...good(), [`${O}/`]: version("/", "en", PAIR + alt({ de: "https://example.org/de/" })) });
    expect(r.site.hreflang?.checked).toBeGreaterThan(0);
    expect(r.site.hreflang?.unverified).toEqual(["/"]);
    expect(dashboardStatus(r, "hreflang-no-return")).toBe("not-measured");
  });
  it("reports languages without annotations, unless the sitemap could not be read", async () => {
    const plain = { ...good(), [`${O}/`]: version("/", "en", ""), [`${O}/en/`]: version("/en/", "en-GB", ""), [`${O}/it/`]: version("/it/", "it", "") };
    expect(hreflang(await audit(plain))).toEqual(["hreflang-missing hreflang"]);
    expect(hreflang(await audit({ ...plain, [`${O}/`]: version("/", "en", "").replace("</main>", '<a href="/it/">Italiano</a></main>'), [`${O}/sitemap.xml`]: { status: 503 } }))).toEqual([]);
    expect(hreflang(await audit({ ...plain, [`${O}/it/`]: version("/it/", "en-US", "") }))).toEqual([]);
    const noindex = await audit({ ...plain, [`${O}/it/`]: version("/it/", "it", '<meta name="robots" content="noindex">') });
    expect(dashboardStatus(noindex, "hreflang-missing")).toBe("not-measured");
    const sitemaps = Array.from({ length: 25 }, (_, i) => `${O}/sitemap-${i}.xml`);
    const sitemapIndex = `<sitemapindex>${sitemaps.map((u) => `<sitemap><loc>${u}</loc></sitemap>`).join("")}</sitemapindex>`;
    const incomplete = await audit({
      ...plain,
      ...Object.fromEntries(sitemaps.map((u) => [u, good()[`${O}/sitemap.xml`]])),
      [`${O}/sitemap.xml`]: sitemapIndex,
    });
    expect(incomplete.site.hreflang?.sitemapComplete).toBe(false);
    expect(dashboardStatus(incomplete, "hreflang-missing")).toBe("not-measured");
    expect(compareAudits(await audit(plain), incomplete).unverified.map((i) => i.id)).toContain("hreflang-missing");
    const withAnnotations = await audit({
      ...good(),
      ...Object.fromEntries(sitemaps.map((u) => [u, good()[`${O}/sitemap.xml`]])),
      [`${O}/sitemap.xml`]: sitemapIndex,
    });
    expect(withAnnotations.site.hreflang?.annotated).toBeGreaterThan(0);
    expect(dashboardStatus(withAnnotations, "hreflang-invalid-code")).toBe("not-measured");
  });
  it("combines alternate declarations for a page across sitemap files", async () => {
    const sitemaps = ["en", "it"].map((lang) => `${O}/sitemap-${lang}.xml`);
    const entry = (loc: string, lang: string, target: string) =>
      `<url><loc>${O}${loc}</loc><xhtml:link rel="alternate" hreflang="${lang}" href="${O}${target}"/></url>`;
    const r = await audit({
      ...good(),
      [`${O}/`]: version("/", "en", ""),
      [`${O}/sitemap.xml`]: `<sitemapindex>${sitemaps.map((u) => `<sitemap><loc>${u}</loc></sitemap>`).join("")}</sitemapindex>`,
      [sitemaps[0]]: `<urlset>${entry("/", "en", "/")}</urlset>`,
      [sitemaps[1]]: `<urlset>${entry("/", "it", "/it/")}</urlset>`,
    });
    const home = r.pages.find((p) => p.url === `${O}/`);
    expect(home?.ok && home.alternates?.map((link) => link.hreflang)).toEqual(["en", "it"]);
  });
  it("checks a dev server against its own copies", async () => {
    const L = "http://localhost:3000";
    const local = Object.fromEntries(Object.entries(good()).map(([u, r]) => [u.replace(O, L), r]));
    const r = await runAudit({ url: `${L}/`, fetch: fakeFetch(local) });
    expect(hreflang(r)).toEqual([]);
    expect(r.site.hreflang).toMatchObject({ annotated: 3, checked: 3 });
  });
  it("keeps the overall score, and confirms a fix only when the version was read", async () => {
    const before = await audit({ ...good(), [`${O}/it/`]: version("/it/", "it", alt({ it: `${O}/it/` })) });
    const fixed = await audit(good());
    expect(before.score.overall).toBe(fixed.score.overall);
    expect(before.scores!.seo!).toBeLessThan(fixed.scores!.seo!);
    expect(compareAudits(before, fixed).resolved.map((i) => i.id)).toContain("hreflang-no-return");
    const unread = await audit({ ...good(), [`${O}/it/`]: { status: 429 } });
    expect(compareAudits(before, unread).resolved.map((i) => i.id)).not.toContain("hreflang-no-return");
    expect(compareAudits(before, unread).unverified.map((i) => i.id)).toContain("hreflang-no-return");
  });
});
