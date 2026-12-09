import { describe, expect, it } from "vitest";
import { runAudit } from "../src/audit.js";
import { evaluateRobots, parseRobots } from "../src/robots.js";
import { hasNoindex } from "../src/checks.js";
import { fakeFetch, page } from "./helpers.js";

const origin = "http://localhost:4321";
const ids = (r: Awaited<ReturnType<typeof runAudit>>) => r.issues.map((i) => i.id);
const audit = (routes: Parameters<typeof fakeFetch>[0]) => runAudit({ url: origin, fetch: fakeFetch({ [`${origin}/`]: page({ canonical: origin }), ...routes }) });

describe("URL-specific robots verdicts", () => {
  it("uses longest matches, wildcard endings, queries, and allow on ties", () => {
    const robots = parseRobots("User-agent: *\nDisallow: /\nAllow: /public/\nDisallow: /*.pdf$\nAllow: /same\nDisallow: /same");
    expect(evaluateRobots(robots, "Googlebot", `${origin}/private`).allowed).toBe(false);
    expect(evaluateRobots(robots, "Googlebot", `${origin}/public/about`).allowed).toBe(true);
    expect(evaluateRobots(robots, "Googlebot", `${origin}/same`).allowed).toBe(true);
    expect(evaluateRobots(parseRobots("User-agent: *\nDisallow: /*.pdf$"), "Googlebot", `${origin}/file.pdf?download=1`).allowed).toBe(true);
    expect(evaluateRobots(parseRobots("User-agent: *\nDisallow: /*.pdf$"), "Googlebot", `${origin}/file.pdf`).allowed).toBe(false);
    expect(evaluateRobots(parseRobots("User-agent: *\nAllow: /page\nDisallow: /*.htm"), "Googlebot", "/page.htm").allowed).toBe(false);
  });
  it("combines specific groups without adding wildcard group rules", () => {
    const r = parseRobots("User-agent: *\nDisallow: /\nUser-agent: Googlebot\nDisallow: /one\nUser-agent: Googlebot\nDisallow: /two");
    expect(evaluateRobots(r, "Googlebot", "/three").allowed).toBe(true);
    expect(evaluateRobots(r, "Googlebot", "/two").allowed).toBe(false);
  });
  it("matches UTF-8, encoded unreserved characters, and case-sensitive paths", () => {
    const r = parseRobots("User-agent: *\nDisallow: /caffè\nDisallow: /%7eprivate\nDisallow: /Upper\nDisallow: /reserved%2Fpath");
    expect(evaluateRobots(r, "Googlebot", "/caff%C3%A8").allowed).toBe(false);
    expect(evaluateRobots(r, "Googlebot", "/~private").allowed).toBe(false);
    expect(evaluateRobots(r, "Googlebot", "/upper").allowed).toBe(true);
    expect(evaluateRobots(r, "Googlebot", "/reserved/path").allowed).toBe(true);
    expect(evaluateRobots(r, "Googlebot", "/reserved%2fpath").allowed).toBe(false);
  });
});

describe("Indexing measurements", () => {
  it.each([503, 429, 403])("keeps HTTP %i robots rules unknown, not missing or allowed", async (status) => {
    const r = await audit({ [`${origin}/robots.txt`]: { status } });
    expect(r.site.bots.every((b) => b.status === "unknown")).toBe(true);
    expect(ids(r)).toContain("robots-unavailable");
    expect(ids(r)).not.toContain("robots-missing");
  });
  it("does not pretend that a failed robots fetch is a missing file", async () => {
    const base = fakeFetch({ [`${origin}/`]: page() });
    const fetch: typeof globalThis.fetch = (input, init) => String(input).endsWith("robots.txt") ? Promise.reject(new Error("network failed")) : base(input, init);
    const r = await runAudit({ url: origin, fetch });
    expect(r.site.bots.every((b) => b.status === "unknown")).toBe(true);
    expect(ids(r)).not.toContain("robots-missing");
  });
  it("reports user-triggered fetch restrictions without a search penalty", async () => {
    const r = await audit({ [`${origin}/robots.txt`]: "User-agent: ChatGPT-User\nDisallow: /\nUser-agent: Claude-User\nDisallow: /" });
    expect(r.issues.find((i) => i.id === "user-fetch-restricted:ChatGPT-User")?.severity).toBe("info");
    expect(ids(r)).not.toContain("ai-bot-blocked:ChatGPT-User");
    expect(ids(r)).not.toContain("ai-bot-blocked:Claude-User");
  });
  it("follows internal links even with a sitemap and applies per-URL rules", async () => {
    const r = await audit({
      [`${origin}/`]: page({ canonical: origin, body: '<a href="/hidden">Hidden</a><a href="/private">Private</a>' }),
      // A disallowed URL is audited when the sitemap lists it; a disallowed link alone is not followed.
      [`${origin}/sitemap.xml`]: `<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/private</loc></url></urlset>`,
      [`${origin}/robots.txt`]: "User-agent: Googlebot\nDisallow: /private",
      [`${origin}/hidden`]: page({ canonical: `${origin}/hidden`, head: '<meta name="robots" content="noindex">' }),
      [`${origin}/private`]: page({ canonical: `${origin}/private` }),
    });
    expect(r.pages.map((p) => p.url)).toContain(`${origin}/hidden`);
    expect(r.issues.find((i) => i.id === "page-noindex")?.where).toBe("/hidden");
    expect(ids(r)).not.toContain("noindex-in-sitemap");
    expect(r.issues.find((i) => i.id === "page-bot-blocked:Googlebot")?.where).toBe("/private");
  });
  it("records actual sitemap membership rather than treating every parsed page as listed", async () => {
    const r = await audit({
      [`${origin}/`]: page({ canonical: origin, head: '<meta name="robots" content="none">' }),
      [`${origin}/sitemap.xml`]: `<urlset><url><loc>${origin}/other</loc></url></urlset>`,
      [`${origin}/other`]: page({ canonical: `${origin}/other`, head: '<meta name="robots" content="noindex">' }),
    });
    expect(r.issues.find((i) => i.id === "page-noindex")?.where).toBe("/");
    expect(r.issues.find((i) => i.id === "noindex-in-sitemap")?.where).toBe("/other");
  });
  it("accepts none and noindex tokens but not longer unrelated words", () => {
    expect(hasNoindex("googlebot: noindex, nofollow")).toBe(true);
    expect(hasNoindex("none")).toBe(true);
    expect(hasNoindex("x-noindex-value")).toBe(false);
  });
  it("does not turn an intentional noindex page with a self canonical into a canonical error", async () => {
    const r = await audit({ [`${origin}/`]: page({ canonical: `${origin}/`, head: '<meta name="robots" content="noindex">' }) });
    expect(ids(r)).toContain("page-noindex");
    expect(ids(r)).not.toContain("canonical-target-noindex");
  });
  it("reports a broken canonical target and verifies each unique target once", async () => {
    const base = fakeFetch({
      [`${origin}/`]: page({ canonical: "/missing", body: '<a href="/about">About</a>' }),
      [`${origin}/about`]: page({ canonical: "/missing" }),
    });
    let requests = 0;
    const fetch: typeof globalThis.fetch = (input, init) => { if (String(input).endsWith("/missing")) requests++; return base(input, init); };
    const r = await runAudit({ url: origin, fetch });
    expect(r.issues.filter((i) => i.id === "canonical-target-error")).toHaveLength(2);
    expect(requests).toBe(1);
  });
  it("flags redirecting and noindex canonical targets", async () => {
    const r = await audit({
      [`${origin}/`]: page({ canonical: "/old" }),
      [`${origin}/old`]: { status: 301, headers: { location: "/new" } },
      [`${origin}/new`]: page({ canonical: "/new", head: '<meta name="robots" content="noindex">' }),
    });
    expect(ids(r)).toEqual(expect.arrayContaining(["canonical-target-noindex", "canonical-target-redirect"]));
  });
  it("honors X-Robots-Tag on canonical targets and skips foreign targets", async () => {
    const r = await audit({ [`${origin}/`]: page({ canonical: "/file.pdf" }), [`${origin}/file.pdf`]: { headers: { "content-type": "application/pdf", "x-robots-tag": "none" } } });
    expect(ids(r)).toContain("canonical-target-noindex");
    const calls: string[] = [];
    const base = fakeFetch({ [`${origin}/`]: page({ canonical: "https://external.example/" }) });
    await runAudit({ url: origin, fetch: (input, init) => { calls.push(String(input)); return base(input, init); } });
    expect(calls).not.toContain("https://external.example/");
  });
  it("keeps an unreachable canonical target unverified, not broken", async () => {
    const base = fakeFetch({ [`${origin}/`]: page({ canonical: "/missing" }) });
    const r = await runAudit({ url: origin, fetch: (input, init) => String(input).endsWith("/missing") ? Promise.reject(new Error("timeout")) : base(input, init) });
    expect(ids(r)).toContain("canonical-target-unverified");
    expect(ids(r)).not.toContain("canonical-target-error");
  });
  it("reports sampling limits and keeps query variants distinct", async () => {
    const r = await runAudit({ url: origin, maxPages: 1, fetch: fakeFetch({ [`${origin}/`]: page({ canonical: origin, body: '<a href="/product?id=1">One</a><a href="/product?id=2">Two</a>' }) }) });
    expect(r.site.coverage).toMatchObject({ discovered: 3, audited: 1, truncated: true });
  });
});
