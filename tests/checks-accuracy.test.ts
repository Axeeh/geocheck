import { describe, expect, it } from "vitest";
import { parsePage } from "../src/html.js";
import { checkPage, checkSiteWide, isContentPage, isLocalBusinessItem, isLocalBusinessType, summarize } from "../src/checks.js";
import type { PageResult } from "../src/types.js";

const origin = "https://example.com";
const prose = "A sourdough loaf rests overnight in a cool room before baking at dawn on a stone hearth. ".repeat(14);
const jsonLd = (value: object) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;

type OkPage = Extract<PageResult, { ok: true }>;

function makePage(
  path: string,
  html: string,
  overrides: Partial<Pick<OkPage, "xRobots" | "inSitemap" | "finalUrl">> = {},
): OkPage {
  const url = `${origin}${path}`;
  const finalUrl = overrides.finalUrl ?? url;
  const parsed = parsePage(finalUrl, html, { origin });
  return {
    ok: true,
    url,
    finalUrl,
    status: 200,
    ms: 20,
    kb: Math.round(html.length / 1024),
    xRobots: overrides.xRobots ?? null,
    ...(overrides.inSitemap === undefined ? {} : { inSitemap: overrides.inSitemap }),
    ...parsed,
  };
}

function doc({ head = "", body = `<main><h1>Example</h1><p>${prose}</p></main>` }: { head?: string; body?: string } = {}): string {
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Example Page Title Here</title>
<meta name="description" content="A clear summary of the example page that sits comfortably within the recommended description length for search results.">
<link rel="canonical" href="https://example.com/">
<meta property="og:image" content="https://example.com/og.jpg">
${head}
</head><body>${body}</body></html>`;
}

describe("empty <main> shell fallback", () => {
  it("avoids false js-rendered-content when real content sits outside an empty <main>", () => {
    const scripts = "<script src='/bundle.js'></script>".repeat(12);
    const p = makePage("/products/gift-box", doc({
      head: scripts,
      body: `<header><nav><a href="/">Home</a></nav></header>
        <main><span class="empty-slot"></span></main>
        <div class="product-detail"><h1>Seasonal Gift Box</h1><p>${prose}</p></div>
        <footer><p>Footer links</p></footer>`,
    }));
    expect(p.words).toBeGreaterThan(150);
    const ids = checkPage(p, { origin, isLocal: false, crawled: false }).map((i) => i.id);
    expect(ids).not.toContain("js-rendered-content");
    expect(ids).not.toContain("thin-content");
  });

  it("still flags js-rendered-content when both <main> and the chrome-stripped body are empty", () => {
    const scripts = "<script src='/app.js'></script>".repeat(8);
    const p = makePage("/app", doc({
      head: scripts,
      body: `<header><nav>Home About Contact</nav></header><main><div id="root"></div></main><footer>Copyright</footer>`,
    }));
    expect(p.words).toBe(0);
    const ids = checkPage(p, { origin, isLocal: false, crawled: false }).map((i) => i.id);
    expect(ids).toContain("js-rendered-content");
  });
});

describe("noindex pages and content-volume checks", () => {
  const scripts = "<script src='/app.js'></script>".repeat(6);

  it("skips js-rendered-content and thin-content on meta robots noindex pages while keeping noindex-in-sitemap", () => {
    const p = makePage("/en-US/404", doc({
      head: `<meta name="robots" content="noindex, nofollow">${scripts}`,
      body: `<main><h1>Page not found</h1><p>Sorry, this page could not be found.</p></main>`,
    }), { inSitemap: true });
    const ids = checkPage(p, { origin, isLocal: false, crawled: false }).map((i) => i.id);
    expect(ids).toContain("noindex-in-sitemap");
    expect(ids).not.toContain("js-rendered-content");
    expect(ids).not.toContain("thin-content");
  });

  it("skips js-rendered-content on X-Robots-Tag noindex pages", () => {
    const p = makePage("/private-status", doc({
      head: scripts,
      body: `<main><h1>Status</h1><p>Signed out.</p></main>`,
    }), { xRobots: "noindex, nofollow", inSitemap: false });
    const ids = checkPage(p, { origin, isLocal: false, crawled: false }).map((i) => i.id);
    expect(ids).toContain("page-noindex");
    expect(ids).not.toContain("js-rendered-content");
    expect(ids).not.toContain("thin-content");
  });
});

describe("article and listing detection (no-author and no-dates)", () => {
  const teaserCards = Array.from({ length: 8 }, (_, i) =>
    `<article><h2><a href="/story-${i}">Headline number ${i}</a></h2><p>Short teaser summary of twenty words covering a recent development in the regional news feed today.</p></article>`,
  ).join("");

  it("never marks home pages or locale home pages as articles", () => {
    const rootHome = makePage("/", doc({
      head: `<meta property="og:type" content="article">${jsonLd({ "@type": "BlogPosting" })}`,
      body: `<main><h1>Front Page</h1>${teaserCards}</main>`,
    }));
    const localeHome = makePage("/", doc({
      body: `<main><h1>Front Page</h1>${teaserCards}</main>`,
    }), { finalUrl: `${origin}/it/it/` });
    const enHome = makePage("/en-US/", doc({
      body: `<main><h1>Docs Home</h1>${teaserCards}</main>`,
    }));

    for (const p of [rootHome, localeHome, enHome]) {
      expect(p.contentSignals?.article).toBe(false);
      expect(checkPage(p, { origin, isLocal: false, crawled: false }).map((i) => i.id)).not.toContain("no-author");
    }
  });

  it("does not mark multi-card listing or CollectionPage/ItemList archives as articles", () => {
    const tagListing = makePage("/topic/sports", doc({
      head: `<meta property="og:type" content="article">${jsonLd({ "@graph": [{ "@type": "Organization" }, { "@type": "CollectionPage" }, { "@type": "BreadcrumbList" }] })}`,
      body: `<main><h1>Sports</h1>${teaserCards}</main>`,
    }));
    const blogIndex = makePage("/en-US/blog/", doc({
      body: `<main><h1>Blog</h1>${teaserCards}</main>`,
    }));
    const itemListPage = makePage("/directory/guides", doc({
      head: jsonLd({ "@type": "ItemList" }),
      body: `<main><h1>Guides</h1><article><p>${prose}</p></article></main>`,
    }));
    const divTeasersCyrillic = makePage("/раздел/новости", doc({
      head: `<meta property="og:type" content="article">`,
      body: `<main><h1>Новости</h1>${Array.from({ length: 6 }, (_, i) =>
        `<div class="card"><h2><a href="/post-${i}">Заголовок новости ${i}</a></h2><p>Краткое описание материала в ленте.</p></div>`).join("")}</main>`,
    }));

    for (const p of [tagListing, blogIndex, itemListPage, divTeasersCyrillic]) {
      expect(p.contentSignals?.listing).toBe(true);
      expect(p.contentSignals?.article).toBe(false);
      expect(isContentPage(p)).toBe(false);
      expect(checkPage(p, { origin, isLocal: false, crawled: false }).map((i) => i.id)).not.toContain("no-author");
    }
  });

  it("still detects real articles including pages with a dominant <article> plus related cards", () => {
    const realWithRelated = makePage("/2026/05/sourdough-fermentation", doc({
      body: `<main><article><h1>Sourdough Fermentation</h1><p>${prose}</p></article>
        <section class="related">
          <article><h3><a href="/a">Related one</a></h3><p>Short blurb.</p></article>
          <article><h3><a href="/b">Related two</a></h3><p>Short blurb.</p></article>
          <article><h3><a href="/c">Related three</a></h3><p>Short blurb.</p></article>
        </section></main>`,
    }));
    expect(realWithRelated.contentSignals?.listing).toBe(false);
    expect(realWithRelated.contentSignals?.article).toBe(true);
    expect(checkPage(realWithRelated, { origin, isLocal: false, crawled: false }).map((i) => i.id)).toContain("no-author");

    const attributedArticle = makePage("/2026/05/rye-bread", doc({
      head: jsonLd({ "@type": "NewsArticle", datePublished: "2026-05-01", author: { "@type": "Person", name: "Alex Example" } }),
      body: `<main><article><h1>Rye Bread</h1><p>${prose}</p></article></main>`,
    }));
    expect(attributedArticle.contentSignals?.article).toBe(true);
    expect(attributedArticle.contentSignals?.dated).toBe(true);
    expect(attributedArticle.contentSignals?.attributed).toBe(true);
    expect(checkPage(attributedArticle, { origin, isLocal: false, crawled: false }).map((i) => i.id)).not.toContain("no-author");
  });

  it("does not emit no-dates when the sample contains only home, listing or product pages", () => {
    const home = makePage("/", doc({ body: `<main><h1>News</h1>${teaserCards}</main>` }));
    const tag1 = makePage("/topic/a", doc({
      head: jsonLd({ "@type": "CollectionPage" }),
      body: `<main><h1>Topic A</h1>${teaserCards}</main>`,
    }));
    const product = makePage("/p/olive-oil", doc({
      head: jsonLd({ "@type": "Product" }),
      body: `<main><h1>Olive Oil</h1><p>${prose}</p></main>`,
    }));
    const pages = [home, tag1, product];
    const summary = summarize(pages);
    const issues = checkSiteWide(pages, { ...summary, llmsTxt: { status: 200, present: true } }, origin, home.url);
    expect(issues.map((i) => i.id)).not.toContain("no-dates");
  });

  it("emits no-dates when real content or article pages exist and none have dates", () => {
    const home = makePage("/", doc({ body: `<main><h1>Site</h1><p>${prose}</p></main>` }));
    const article = makePage("/guides/baking", doc({
      head: jsonLd({ "@type": "Article", author: "Alex Example" }),
      body: `<main><article><h1>Baking Guide</h1><p>${prose}</p></article></main>`,
    }));
    const pages = [home, article];
    const summary = summarize(pages);
    const issues = checkSiteWide(pages, { ...summary, llmsTxt: { status: 200, present: true } }, origin, home.url);
    expect(issues.map((i) => i.id)).toContain("no-dates");
  });
});

describe("local business detection and local-category rules", () => {
  it("recognizes LocalBusiness subtypes and excludes OnlineStore/plain Organization", () => {
    for (const type of ["LocalBusiness", "Restaurant", "Bakery", "Store", "Dentist", "AutoRepair", "LodgingBusiness", "FoodEstablishment", "https://schema.org/Hotel"]) {
      expect(isLocalBusinessType(type)).toBe(true);
    }
    for (const type of ["Organization", "NewsMediaOrganization", "OnlineStore", "Corporation", "WebSite"]) {
      expect(isLocalBusinessType(type)).toBe(false);
    }
  });

  it("treats an Organization with postal address plus phone or opening hours as a local business", () => {
    expect(isLocalBusinessItem({ type: "Organization", hasAddress: true, telephone: "+1-555-0100", hasOpeningHours: false })).toBe(true);
    expect(isLocalBusinessItem({ type: "Organization", hasAddress: true, telephone: null, hasOpeningHours: true })).toBe(true);
    expect(isLocalBusinessItem({ type: "Organization", hasAddress: true, telephone: null, hasOpeningHours: false })).toBe(false);
    expect(isLocalBusinessItem({ type: "Organization", hasAddress: false, telephone: "+1-555-0100", hasOpeningHours: false })).toBe(false);
  });

  it("treats a web shop that also names a store subtype as local only with a postal address", () => {
    expect(isLocalBusinessItem({ type: "OnlineStore,FurnitureStore", hasAddress: false, telephone: null, hasOpeningHours: false })).toBe(false);
    expect(isLocalBusinessItem({ type: "OnlineStore,FurnitureStore", hasAddress: true, telephone: "+1-555-0100", hasOpeningHours: false })).toBe(true);
  });

  it("sets nap.localBusiness=false and skips no-click-to-call on non-local sites", () => {
    const pages = [
      makePage("/", doc({
        head: jsonLd({ "@graph": [{ "@type": "WebSite" }, { "@type": "OnlineStore" }, { "@type": "Organization" }] }),
      })),
    ];
    const summary = summarize(pages);
    expect(summary.nap.localBusiness).toBe(false);
    const issues = checkSiteWide(pages, { ...summary, llmsTxt: { status: 200, present: true } }, origin);
    expect(issues.map((i) => i.id)).not.toContain("no-click-to-call");
  });

  it("sets nap.localBusiness=true and checks no-click-to-call on local businesses", () => {
    const noPhone = [
      makePage("/", doc({
        head: jsonLd({ "@type": "Restaurant", name: "Example Bistro" }),
      })),
    ];
    const summaryNoPhone = summarize(noPhone);
    expect(summaryNoPhone.nap.localBusiness).toBe(true);
    const issuesNoPhone = checkSiteWide(noPhone, { ...summaryNoPhone, llmsTxt: { status: 200, present: true } }, origin);
    expect(issuesNoPhone.map((i) => i.id)).toContain("no-click-to-call");

    const withAddressAndHours = [
      makePage("/", doc({
        head: jsonLd({
          "@type": "Organization",
          name: "Example Clinic",
          address: { "@type": "PostalAddress", streetAddress: "10 River Road", addressLocality: "Riverside" },
          openingHoursSpecification: [{ "@type": "OpeningHoursSpecification", dayOfWeek: "Monday", opens: "09:00", closes: "17:00" }],
        }),
        body: `<main><h1>Example Clinic</h1><p>${prose}</p><a href="tel:+15550100">Call</a></main>`,
      })),
    ];
    const summaryWithPhone = summarize(withAddressAndHours);
    expect(summaryWithPhone.nap.localBusiness).toBe(true);
    const issuesWithPhone = checkSiteWide(withAddressAndHours, { ...summaryWithPhone, llmsTxt: { status: 200, present: true } }, origin);
    expect(issuesWithPhone.map((i) => i.id)).not.toContain("no-click-to-call");
  });

  it("still reports phone-mismatch when both JSON-LD telephone and clickable tel: exist and differ", () => {
    const pages = [
      makePage("/", doc({
        head: jsonLd({ "@type": "Organization", telephone: "+15550199" }),
        body: `<main><h1>Example Corp</h1><p>${prose}</p><a href="tel:+15550100">Call</a></main>`,
      })),
    ];
    const summary = summarize(pages);
    expect(summary.nap.localBusiness).toBe(false);
    const issues = checkSiteWide(pages, { ...summary, llmsTxt: { status: 200, present: true } }, origin);
    expect(issues.map((i) => i.id)).toContain("phone-mismatch");
    expect(issues.map((i) => i.id)).not.toContain("no-click-to-call");
  });

  it("does not report phone-mismatch for the national and international forms of one number", () => {
    const page = (ld: string, tel: string) => [
      makePage("/", doc({
        head: jsonLd({ "@type": "Organization", telephone: ld }),
        body: `<main><h1>Example Corp</h1><p>${prose}</p><a href="tel:${tel}">Call</a></main>`,
      })),
    ];
    const ids = (pages: ReturnType<typeof page>, prefix?: string) =>
      checkSiteWide(pages, { ...summarize(pages, prefix), llmsTxt: { status: 200, present: true } }, origin).map((i) => i.id);
    expect(ids(page("+44 20 7946 0000", "020 7946 0000"))).not.toContain("phone-mismatch");
    expect(ids(page("+44 (0)20 7946 0000", "+442079460000"))).not.toContain("phone-mismatch");
    expect(ids(page("020 7946 0000", "+44-20-7946-0000"), "+44")).not.toContain("phone-mismatch");
    expect(ids(page("+44 20 7946 0001", "020 7946 0000"))).toContain("phone-mismatch");
  });
});
