/**
 * Every check is a pure function from measured data to issues. Each issue is a
 * measurement, not an opinion: the message says what was seen and where.
 * Rule ids are documented in docs/checks.md.
 */
import { CLASSIC_SEARCH, evaluateRobots } from "./robots.js";
import type { Robots } from "./robots.js";
import { blocksSnippets, isHomePath, normPhone, samePhone } from "./html.js";
import type { BotVerdict, CanonicalTarget, Category, Hop, Issue, JsonLdItem, PageResult, PageSpeed, Scope, Severity, SiteData } from "./types.js";

type OkPage = Extract<PageResult, { ok: true }>;

const issue = (id: string, severity: Severity, category: Category, scope: Scope, message: string, where?: string): Issue =>
  where === undefined ? { id, severity, category, scope, message } : { id, severity, category, scope, message, where };

export const pathOf = (u: string): string => {
  try {
    const url = new URL(u);
    return url.pathname + url.search;
  } catch {
    return u;
  }
};

export function checkHome(status: number, url: string, blocked?: string | null): Issue[] {
  if (blocked) {
    // The wall answered, not the site: nothing about the home page itself was measured.
    return [issue("bot-protection", "info", "crawl", "site",
      `Bot protection (${blocked}) answered geocheck with status ${status} instead of the page, so the pages behind it were not measured. Search and AI crawlers may be let through or blocked: check Search Console and your server logs`, url)];
  }
  return status === 200 ? [] : [issue("home-status", "high", "crawl", "site", `Home page does not return 200 (status ${status})`, url)];
}

export function checkRedirects(r: { http: Hop[]; alt: Hop[]; altHost: string }, host: string): Issue[] {
  const out: Issue[] = [];
  // A bot wall on the http:// URL hides the redirect: not measured, not missing.
  if (!r.http.some((h) => h.url.startsWith("https://")) && !r.http.some((h) => h.blocked)) {
    out.push(issue("http-not-https", "high", "crawl", "site", "http:// does not redirect to https://", `http://${host}/`));
  }
  if (r.http.length > 3) {
    out.push(issue("redirect-chain", "low", "crawl", "site", `Chain of ${r.http.length - 1} redirects from http`, `http://${host}/`));
  }
  const last = r.alt.at(-1);
  // A challenge from bot protection on the other host is not a second copy of the site.
  if (r.alt.length === 1 && last?.status === 200 && !last.blocked) {
    out.push(issue("duplicate-host", "medium", "crawl", "site", `${r.altHost} answers 200 without redirecting: two copies of the same site`, `https://${r.altHost}/`));
  }
  return out;
}

export function checkRobots(robots: SiteData["robots"], bots: BotVerdict[], origin: string): Issue[] {
  const out: Issue[] = [];
  const where = `${origin}/robots.txt`;
  if (robots.blocked) {
    // Not measured: no cost, and never "missing".
    out.push(issue("robots-unavailable", "info", "crawl", "site", `robots.txt could not be read: bot protection (${robots.blocked}) answered instead, so declared crawler rules are unknown`, where));
  } else if (robots.status === 200) {
    if (!robots.sitemaps.length) out.push(issue("robots-no-sitemap", "low", "crawl", "site", "robots.txt does not point to a sitemap (no Sitemap: line)", where));
  } else if (robots.status === 404 || robots.status === 410) {
    out.push(issue("robots-missing", "medium", "crawl", "site", `robots.txt not found (status ${robots.status})`, where));
  } else {
    out.push(issue("robots-unavailable", robots.status === 0 ? "info" : "medium", "crawl", "site", `robots.txt could not be read (status ${robots.status || "no answer"}): declared crawler rules are unknown`, where));
  }
  for (const b of bots) {
    if (b.status === "blocked" && b.kind === "user") {
      out.push(issue(`user-fetch-restricted:${b.name}`, "info", "ai", "site", `${b.name} is disallowed in robots.txt for user-triggered fetches; this is not a search indexing verdict`, where));
    }
    if (b.status === "blocked" && b.kind === "training") {
      out.push(issue(`ai-training-blocked:${b.name}`, "info", "ai", "site", `${b.name} is disallowed in robots.txt for AI training`, where));
    }
    if (b.status !== "blocked" || b.kind !== "search") continue;
    if (CLASSIC_SEARCH.has(b.name)) {
      out.push(issue("search-bot-blocked", "high", "crawl", "site", `${b.name} is blocked in robots.txt: crawling the site's content is disallowed (URLs may still be indexed)`, where));
    } else {
      out.push(issue(`ai-bot-blocked:${b.name}`, "high", "ai", "site", `${b.name} is blocked in robots.txt: the site cannot be fetched to answer questions in that engine`, where));
    }
  }
  return out;
}

export const hasNoindex = (value: string | null): boolean => /(?:^|[\s,;:])(noindex|none)(?=$|[\s,;])/i.test(value ?? "");

export function checkPageRobots(p: OkPage, robots: Robots): Issue[] {
  return robots.bots.filter((b) => b.kind === "search" && b.status !== "blocked").flatMap((b) => {
    const verdict = evaluateRobots(robots, b.name, p.finalUrl);
    return verdict.allowed ? [] : [issue(`page-bot-blocked:${b.name}`, "high", CLASSIC_SEARCH.has(b.name) ? "crawl" : "ai", "page",
      `${b.name} is disallowed for this URL by robots.txt (${verdict.rule})`, pathOf(p.url))];
  });
}

export function checkCanonicalTarget(p: OkPage, target: CanonicalTarget): Issue[] {
  const add = (id: string, severity: Severity, message: string) => issue(id, severity, "onpage", "page", message, pathOf(p.url));
  const out: Issue[] = [];
  if (target.status === 0) return [add("canonical-target-unverified", "info", `Canonical target could not be fetched: ${target.url} (${target.error ?? "no answer"})`)];
  if (target.status !== 200) out.push(add("canonical-target-error", "high", `Canonical target answers ${target.status}: ${target.url}`));
  const self = new URL(p.finalUrl);
  self.hash = "";
  // An intentionally excluded page can legitimately retain its own canonical.
  if (target.noindex && target.url !== self.href) out.push(add("canonical-target-noindex", "high", `Canonical target asks not to be indexed: ${target.url}`));
  if (target.url !== target.finalUrl) out.push(add("canonical-target-redirect", "medium", `Canonical target redirects to ${target.finalUrl}: use the final URL`));
  return out;
}

export function checkSitemap(
  sitemap: { count: number; candidates: string[]; urls: string[]; read?: Hop[] },
  status: SiteData["sitemapStatus"],
  { origin, isLocal }: { origin: string; isLocal: boolean },
): Issue[] {
  const out: Issue[] = [];
  if (!sitemap.count && !sitemapReadUnavailable(sitemap.read ?? [])) {
    out.push(issue("sitemap-missing", "medium", "crawl", "site", "No readable sitemap", sitemap.candidates.join(", ")));
  }
  const foreign = sitemap.urls.filter((u) => {
    try {
      return new URL(u).origin !== origin;
    } catch {
      return true;
    }
  });
  if (foreign.length && !isLocal) {
    out.push(issue("sitemap-foreign-urls", "high", "crawl", "site", `${foreign.length} sitemap URLs point to another host or protocol (e.g. ${foreign[0]})`, "sitemap"));
  }
  const redirects = status.filter((r) => r.status >= 300 && r.status < 400);
  // Answers from bot protection are not the site's own status: leave them out.
  const errors = status.filter((r) => !r.blocked && r.status !== 200 && !(r.status >= 300 && r.status < 400));
  if (redirects.length) {
    out.push(issue("sitemap-url-redirect", "medium", "crawl", "site",
      `${redirects.length} sitemap URLs redirect (e.g. ${redirects[0].url} → ${redirects[0].location ?? "?"}): list the final URL instead`, "sitemap"));
  }
  if (errors.length) {
    out.push(issue("sitemap-url-error", "high", "crawl", "site",
      `${errors.length} sitemap URLs do not answer 200 (e.g. ${errors[0].url}: ${errors[0].status || "no answer"})`, "sitemap"));
  }
  return out;
}

export const sitemapReadUnavailable = (read: Hop[]): boolean =>
  read.some(({ status, blocked }) => Boolean(blocked) || status === 0 || status === 401 || status === 403 || status === 429 || status >= 500);

export function checkPage(p: OkPage, { origin, isLocal, crawled }: { origin: string; isLocal: boolean; crawled: boolean }): Issue[] {
  const out: Issue[] = [];
  const w = pathOf(p.url);
  const add = (id: string, severity: Severity, category: Category, message: string) => out.push(issue(id, severity, category, "page", message, w));

  const noindex = hasNoindex(p.robots) || hasNoindex(p.xRobots);
  if (noindex) {
    if (p.inSitemap ?? !crawled) add("noindex-in-sitemap", "high", "crawl", "Page is in the sitemap but has noindex");
    else add("page-noindex", "info", "crawl", "Page asks not to be indexed; verify that this exclusion is intentional");
  }

  if (!p.title) add("title-missing", "high", "onpage", "No <title>");
  else if (p.titleLen > 65) add("title-long", "low", "onpage", `Title is ${p.titleLen} characters (Google cuts around 60)`);
  else if (p.titleLen < 15) add("title-short", "low", "onpage", `Title is only ${p.titleLen} characters: "${p.title}"`);

  if (!p.description) add("description-missing", "medium", "onpage", "No meta description");
  else if (p.descriptionLen > 170 || p.descriptionLen < 70) add("description-length", "low", "onpage", `Meta description is ${p.descriptionLen} characters (aim for about 120-160)`);

  if (!p.canonical) add("canonical-missing", "medium", "onpage", "No canonical link");
  else {
    try {
      const c = new URL(p.canonical, p.finalUrl);
      if (!/^https?:$/.test(c.protocol)) add("canonical-invalid", "high", "onpage", `Canonical must be an HTTP(S) URL: ${c.href}`);
      else if (!isLocal && c.origin !== origin) add("canonical-foreign", "high", "onpage", `Canonical points to another origin: ${c.href}`);
    } catch {
      add("canonical-invalid", "high", "onpage", `Canonical is not a valid URL: ${p.canonical}`);
    }
  }

  if (!p.viewport) add("viewport-missing", "high", "onpage", "No meta viewport: mobile rendering is likely broken");
  if (!p.lang) add("lang-missing", "low", "onpage", "No lang attribute on <html>");
  if (!p.og.image) add("og-image-missing", "low", "onpage", "No og:image: shared links get no preview image");
  else if (!/^https?:\/\//.test(p.og.image)) add("og-image-relative", "low", "onpage", `og:image is a relative URL: ${p.og.image}`);
  if (p.h1.length === 0) add("h1-missing", "medium", "onpage", "No H1");
  else if (p.h1.length > 1) add("h1-multiple", "low", "onpage", `${p.h1.length} H1 headings`);
  if (p.contentSignals?.headingSkip) add("heading-skip", "low", "onpage", `Heading levels skip from ${p.contentSignals.headingSkip}`);
  if (p.imgNoAlt.length) add("img-alt-missing", "medium", "onpage", `${p.imgNoAlt.length}/${p.imgCount} images have no alt attribute`);

  if (!noindex) {
    if (p.words < 60 && p.scripts >= 5) {
      add("js-rendered-content", "high", "ai", `Only ${p.words} words in the served HTML and ${p.scripts} scripts: the text is probably drawn by JavaScript, which AI crawlers do not run`);
    } else if (p.words < 150) {
      add("thin-content", "medium", "onpage", `Thin page: ${p.words} words of content`);
    }
  }
  for (const j of p.jsonld) if (j.error) add("jsonld-invalid", "high", "onpage", `Broken JSON-LD: ${j.error}`);
  if (p.kb > 500) add("html-heavy", "low", "onpage", `Heavy HTML: ${p.kb} KB`);
  const signals = p.contentSignals;
  if (signals?.snippetRestricted || blocksSnippets(p.robots) || blocksSnippets(p.xRobots, true)) {
    add("nosnippet", "medium", "ai", "A robots directive prevents Google from showing a text preview");
  } else if (signals && p.words > 0 && signals.noSnippetWords >= 0.5 * p.words) {
    add("nosnippet", "medium", "ai", `data-nosnippet covers ${signals.noSnippetWords} of ${p.words} content words`);
  }
  if (signals?.article && !signals.attributed) add("no-author", "low", "ai", "No byline or author metadata detected on this article-like page");
  if (signals?.invalidCitationLinks) {
    add("citation-url-invalid", "info", "ai", `${signals.invalidCitationLinks}/${signals.citationLinks} quotation source URLs are empty or invalid`);
  }
  if (signals && isContentPage(p) && !signals.hasListOrTable) {
    add("no-structured-content", "info", "ai", "No lists or tables detected in the page content");
  }
  return out;
}

/** Schema.org LocalBusiness and common physical-location subtypes (lowercase). Excludes OnlineStore/OnlineBusiness. */
export const LOCAL_BUSINESS_TYPES: ReadonlySet<string> = new Set([
  "localbusiness",
  "animalshelter", "veterinarycare", "archiveorganization", "library",
  "automotivebusiness", "autobodyshop", "autodealer", "autopartsstore", "autorental", "autorepair", "autowash", "gasstation", "motorcycledealer", "motorcyclerepair",
  "childcare", "drycleaningorlaundry", "employmentagency", "internetcafe", "recyclingcenter", "selfstorage", "shoppingcenter", "touristinformationcenter", "travelagency",
  "dentist", "emergencyservice", "firestation", "hospital", "policestation", "medicalbusiness", "medicalclinic", "optician", "pharmacy", "physician", "physiotherapy",
  "entertainmentbusiness", "amusementpark", "artgallery", "casino", "comedyclub", "movietheater", "nightclub",
  "financialservice", "accountingservice", "automatedteller", "bankorcreditunion", "insuranceagency",
  "foodestablishment", "bakery", "barorpub", "brewery", "cafeorcoffeeshop", "distillery", "fastfoodrestaurant", "icecreamshop", "restaurant", "winery",
  "governmentoffice", "postoffice",
  "healthandbeautybusiness", "beautysalon", "dayspa", "hairsalon", "healthclub", "nailsalon", "tattooparlor",
  "homeandconstructionbusiness", "electrician", "generalcontractor", "hvacbusiness", "housepainter", "locksmith", "movingcompany", "plumber", "roofingcontractor",
  "legalservice", "attorney", "notary",
  "lodgingbusiness", "bedandbreakfast", "campground", "hostel", "hotel", "motel", "resort", "vacationrental",
  "professionalservice", "radiostation", "televisionstation", "realestateagent",
  "sportsactivitylocation", "bowlingalley", "exercisegym", "golfcourse", "publicswimmingpool", "skiresort", "sportsclub", "stadiumorarena", "tenniscomplex",
  "store", "bikestore", "bookstore", "clothingstore", "computerstore", "conveniencestore", "departmentstore", "electronicsstore", "florist", "furniturestore",
  "gardenstore", "grocerystore", "hardwarestore", "hobbyshop", "homegoodsstore", "jewelrystore", "liquorstore", "mensclothingstore", "mobilephonestore",
  "movierentalstore", "musicstore", "officeequipmentstore", "outletstore", "pawnshop", "petstore", "shoestore", "sportinggoodsstore", "tireshop", "toystore", "wholesalestore",
]);

const typeNames = (type = ""): string[] =>
  type.split(",").map((t) => (t.trim().split(/[/#]/).at(-1) ?? "").toLowerCase()).filter(Boolean);

export const isLocalBusinessType = (type = ""): boolean =>
  typeNames(type).some((name) => LOCAL_BUSINESS_TYPES.has(name));

export const isBusinessType = (type = ""): boolean =>
  isLocalBusinessType(type) || typeNames(type).some((name) => /^(?:[\w]*organization|[\w]*store|[\w]*restaurant|corporation|onlinebusiness)$/i.test(name));

/** True when a JSON-LD item describes a LocalBusiness subtype or an organization with address plus phone or hours. */
export const isLocalBusinessItem = (item: JsonLdItem): boolean => {
  // "OnlineStore, FurnitureStore" is a web shop first: it needs a real address to count as local.
  const online = typeNames(item.type).some((name) => name === "onlinestore" || name === "onlinebusiness");
  if (isLocalBusinessType(item.type) && !online) return true;
  return isBusinessType(item.type) && Boolean(item.hasAddress) && (Boolean(item.telephone) || Boolean(item.hasOpeningHours));
};

const isProductPage = (page: OkPage): boolean =>
  page.jsonld.some((j) => /(?:^|[,/#])Product(?:,|$)/i.test(j.type ?? ""));

export const isContentPage = (page: OkPage): boolean => {
  if (hasNoindex(page.robots) || hasNoindex(page.xRobots)) return false;
  if (page.contentSignals?.listing) return false;
  if (isHomePath(page.url, page.lang) || isHomePath(page.finalUrl, page.lang)) return false;
  if (page.contentSignals?.article) return true;
  return page.words >= 150 && !isProductPage(page);
};

export const llmsMeasured = ({ status, present, blocked }: SiteData["llmsTxt"]): boolean => !blocked && (present || [200, 404, 410].includes(status));

export function summarize(pages: OkPage[], phonePrefix?: string): Pick<SiteData, "nap" | "geo"> {
  const phones = new Set(pages.flatMap((p) => p.tel));
  const ldPhones = new Set(pages.flatMap((p) => p.jsonld.map((j) => j.telephone).filter((t): t is string => Boolean(t)).map((t) => normPhone(t, phonePrefix))));
  const localBusiness = pages.some((p) => p.jsonld.some(isLocalBusinessItem));
  return {
    nap: {
      phonesInLinks: [...phones],
      phonesInJsonLd: [...ldPhones],
      emails: [...new Set(pages.flatMap((p) => p.mail))],
      whatsapp: pages.some((p) => p.whatsapp),
      localBusiness,
    },
    geo: {
      questionHeadings: pages.reduce((n, p) => n + p.questionHeadings.length, 0),
      answerBlocks: pages.reduce((n, p) => n + p.answerBlocks, 0),
      nearAnswerBlocks: pages.reduce((n, p) => n + p.nearAnswerBlocks, 0),
      blocksMeasured: pages.reduce((n, p) => n + p.blocksMeasured, 0),
    },
  };
}

/** JSON-LD phone numbers that match none of the clickable ones; empty when either side has none. */
export function mismatchedPhones(nap: Pick<SiteData["nap"], "phonesInLinks" | "phonesInJsonLd">): string[] {
  if (!nap.phonesInLinks.length) return [];
  return nap.phonesInJsonLd.filter((ph) => !nap.phonesInLinks.some((l) => samePhone(l, ph)));
}

export function checkSiteWide(pages: OkPage[], site: Pick<SiteData, "nap" | "geo" | "llmsTxt">, origin: string, homeUrl = pages[0]?.url): Issue[] {
  const out: Issue[] = [];
  const dup = (field: "title" | "description") => {
    const map = new Map<string, string[]>();
    for (const p of pages) {
      const v = p[field];
      if (v) map.set(v, [...(map.get(v) || []), pathOf(p.url)]);
    }
    return [...map.entries()].filter(([, v]) => v.length > 1);
  };
  for (const [t, where] of dup("title")) out.push(issue("title-duplicate", "medium", "onpage", "site", `Duplicate title "${t.slice(0, 60)}"`, where.join(", ")));
  for (const [, where] of dup("description")) out.push(issue("description-duplicate", "medium", "onpage", "site", "Duplicate meta description", where.join(", ")));

  const home = pages.find((page) => page.url === homeUrl);
  if (home && !home.jsonld.length) {
    out.push(issue("jsonld-missing-home", "medium", "ai", "site", "No structured data (JSON-LD) on the home page: the business is not described as an entity", pathOf(home.url)));
  }
  const business = pages.flatMap((p) => p.jsonld.filter((j) => isBusinessType(j.type)));
  const ids = new Set(business.map((j) => j.id || "(no @id)"));
  if (ids.size > 1) out.push(issue("entity-split", "medium", "ai", "site", `The business appears as ${ids.size} different entities in JSON-LD: ${[...ids].join(" | ")}`, "JSON-LD"));
  if (business.some((j) => j.hasRating)) {
    out.push(issue("self-rating", "info", "onpage", "site", "aggregateRating/review on the business itself: Google ignores self-serving star ratings", "JSON-LD"));
  }
  if (business.length && business.every((j) => j.sameAs === 0)) {
    out.push(issue("same-as-missing", "low", "ai", "site", "No external profile links (sameAs) in detected business or organization JSON-LD", "JSON-LD"));
  }
  const content = pages.filter(isContentPage);
  if (content.length && content.every((p) => p.contentSignals && !p.contentSignals.dated)) {
    out.push(issue("no-dates", "low", "ai", "site", `No publication or modification dates detected across ${content.length} content pages`));
  }

  const { nap, geo } = site;
  const linked = new Set(nap.phonesInLinks);
  for (const ph of mismatchedPhones(nap)) {
    out.push(issue("phone-mismatch", "medium", "local", "site", `Phone in JSON-LD (${ph}) differs from the clickable ones on the site (${[...linked].join(", ")})`, "NAP"));
  }
  if (pages.length && nap.localBusiness && !linked.size && !nap.whatsapp) out.push(issue("no-click-to-call", "medium", "local", "site", "No clickable tel: or WhatsApp link on the audited pages", "contacts"));

  if (pages.length && !geo.questionHeadings) out.push(issue("no-question-headings", "info", "ai", "site", "No heading phrased as a question", "all pages"));
  if (pages.length && !geo.answerBlocks) out.push(issue("no-answer-blocks", "info", "ai", "site", `No 40-60 word first paragraph after an H2 or H3 (${geo.blocksMeasured} paragraphs measured)`, "all pages"));
  if (llmsMeasured(site.llmsTxt) && !site.llmsTxt.present) {
    out.push(issue("llms-txt-missing", "low", "ai", "site", "No llms.txt (a weak signal: no major engine has confirmed using it)", `${origin}/llms.txt`));
  }
  return out;
}

export function checkPageSpeed(psi: PageSpeed): Issue[] {
  if (psi.performance === undefined) return [];
  if (psi.performance < 50) return [issue("pagespeed-poor", "high", "onpage", "site", `PageSpeed mobile ${psi.performance}/100 (LCP ${psi.lcp})`, "home")];
  if (psi.performance < 80) return [issue("pagespeed-average", "medium", "onpage", "site", `PageSpeed mobile ${psi.performance}/100 (LCP ${psi.lcp})`, "home")];
  return [];
}

const ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2, info: 3 };

export function sortIssues(issues: Issue[]): Issue[] {
  return [...issues].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.category.localeCompare(b.category) || a.id.localeCompare(b.id));
}
