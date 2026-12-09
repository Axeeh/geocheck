import { describe, expect, it } from "vitest";
import { runAudit } from "../src/audit.js";
import { computeScore } from "../src/score.js";
import { fakeFetch, page } from "./helpers.js";

const url = "https://example.com/";
const articleUrl = "https://example.com/posts/sourdough";
const longText = "<p>A loaf of sourdough bread rests in a basket until baking time.</p>".repeat(16);
const json = (value: object) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
const article = (fields: object = {}) => json({ "@type": "BlogPosting", ...fields });
const audit = (options: Parameters<typeof page>[0] = {}, headers?: Record<string, string>, target = url) => runAudit({
  url: target, fetch: fakeFetch({ [target]: { body: page({ canonical: target, ...options }), headers } }),
});
const ids = async (...args: Parameters<typeof audit>) => (await audit(...args)).issues.map((i) => i.id);

describe("visibility checks", () => {
  it.each([
    ['<meta name="robots" content="index, nosnippet">', undefined],
    ['<meta name="googlebot" content="max-snippet: 0">', undefined],
    ["", { "x-robots-tag": "googlebot:max-snippet:0" }],
    ["", { "x-robots-tag": "googlebot: noarchive, nosnippet" }],
  ])("detects Google snippet restrictions (%s, %j)", async (head, headers) => {
    expect(await ids({ head }, headers)).toContain("nosnippet");
  });

  it("ignores restrictions for another crawler and small data-nosnippet fragments", async () => {
    expect(await ids({ head: '<meta name="googlebot-news" content="nosnippet">', body: "<span data-nosnippet>Internal note</span>" },
      { "x-robots-tag": "bingbot: nosnippet, max-snippet:0" })).not.toContain("nosnippet");
  });

  it("detects heavy data-nosnippet use, counting nested elements once", async () => {
    const result = await audit({ body: `<section data-nosnippet><span data-nosnippet>Details</span><div>${longText}</div></section>` });
    expect(result.issues).toContainEqual(expect.objectContaining({ id: "nosnippet", severity: "medium" }));
    const first = result.pages[0];
    if (!first.ok) throw new Error("Expected parsed page");
    expect(first.contentSignals?.noSnippetWords).toBe(193);
    expect(result.score).toEqual(computeScore(result.issues.filter((i) => !["nosnippet", "no-dates"].includes(i.id)), 1, { unmeasured: ["local"] }));
  });

  it("checks external profile links only when organization or business markup exists", async () => {
    expect(await ids({ head: json({ "@type": ["Bakery", "LocalBusiness"], sameAs: ["", false] }) })).toContain("same-as-missing");
    expect(await ids({ head: json({ "@type": "Organization", sameAs: "https://example.com/profile" }) })).not.toContain("same-as-missing");
    expect(await ids({ head: article() })).not.toContain("same-as-missing");
  });

  it("looks for dates on content pages, with either HTML or structured dates counting", async () => {
    expect(await ids({ body: longText }, undefined, articleUrl)).toContain("no-dates");
    expect(await ids({ body: longText + '<time datetime="2026-01-15">January 15</time>' }, undefined, articleUrl)).not.toContain("no-dates");
    expect(await ids({ head: article({ dateModified: "2026-01-15T10:00:00Z" }) }, undefined, articleUrl)).not.toContain("no-dates");
    expect(await ids({ head: article({ dateModified: "soon" }) }, undefined, articleUrl)).toContain("no-dates");
    expect(await ids({}, undefined, articleUrl)).not.toContain("no-dates");
  });

  it("checks authors only on article-like pages and accepts visible or structured attribution", async () => {
    expect(await ids({ head: article() }, undefined, articleUrl)).toContain("no-author");
    expect(await ids({ head: article({ author: [{ "@type": "Person", name: "Example Writer" }] }) }, undefined, articleUrl)).not.toContain("no-author");
    expect(await ids({ head: article({ author: {} }), body: '<a rel="author" href="/about">Example Writer</a>' }, undefined, articleUrl)).not.toContain("no-author");
    expect(await ids({ body: longText }, undefined, articleUrl)).not.toContain("no-author");
  });

  it("looks for lists or tables on substantive pages, outside standalone navigation", async () => {
    expect(await ids({ body: longText + "<!-- <ul><li>Ignored</li></ul> -->" }, undefined, articleUrl)).toContain("no-structured-content");
    expect(await ids({ body: longText + "<table><tr><td>Flour</td></tr></table>" }, undefined, articleUrl)).not.toContain("no-structured-content");
    expect(await ids({}, undefined, articleUrl)).not.toContain("no-structured-content");
  });

  it("checks explicitly declared quotation sources without requiring citations", async () => {
    expect(await ids({ body: '<blockquote cite="mailto:hello@example.com">Let the dough rest overnight.</blockquote>' })).toContain("citation-url-invalid");
    expect(await ids({ body: '<q cite="/guide">Let the dough rest overnight.</q><blockquote>Wait until morning.</blockquote>' })).not.toContain("citation-url-invalid");
  });

  it("detects downwards heading skips and permits returning to a higher level", async () => {
    expect(await ids({ body: "<h2>Menu</h2><h4>Bread</h4>" })).toContain("heading-skip");
    expect(await ids({ body: "<h2>Menu</h2><h3>Bread</h3><h4>Rye</h4><h2>Hours</h2>" })).not.toContain("heading-skip");
  });

  it("reports blocked training bots without a penalty or a search block", async () => {
    const result = await runAudit({ url, fetch: fakeFetch({
      [url]: page(), [url + "robots.txt"]: "User-agent: GPTBot\nDisallow: /\nUser-agent: CCBot\nDisallow: /",
    }) });
    expect(result.issues).toContainEqual(expect.objectContaining({ id: "ai-training-blocked:GPTBot", severity: "info" }));
    expect(result.issues).toContainEqual(expect.objectContaining({ id: "ai-training-blocked:CCBot", severity: "info" }));
    expect(result.issues.some((i) => i.id === "search-bot-blocked" || i.id.startsWith("ai-bot-blocked"))).toBe(false);
  });
});
