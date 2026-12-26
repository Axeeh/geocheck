import { createFetcher } from "./fetch.js";
import { detectBotWall } from "./botwall.js";
import { inScope, sampleOrder, scopeOf } from "./sample.js";
import { parsePage } from "./html.js";
import { evaluateRobots, parseRobots, unknownBots } from "./robots.js";
import { readSitemaps } from "./sitemap.js";
import {
  checkHome, checkPage, checkPageSpeed, checkRedirects, checkRobots, checkSitemap, checkSiteWide, sortIssues, summarize,
  checkPageRobots, checkCanonicalTarget, hasNoindex, llmsMeasured, pathOf, sitemapReadUnavailable,
} from "./checks.js";
import { alternateUrl, checkHreflang, checkHreflangMissing, hreflangFromHeader, urlKey, type HreflangTarget } from "./hreflang.js";
import { computeScore } from "./score.js";
import { computeDualScore } from "./dual-score.js";
import type { AuditOptions, AuditResult, CanonicalTarget, Category, FetchResult, HreflangLink, Issue, PageResult, PageSpeed, SiteData } from "./types.js";

export const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; geocheck; +https://github.com/Axeeh/geocheck)";

/** Keep the same legacy score inputs for CLI thresholds and historical baselines. */
const DUAL_SCORE_ONLY = new Set(["nosnippet", "same-as-missing", "no-dates", "no-author", "heading-skip"]);
const inLegacyScore = (id: string): boolean => !DUAL_SCORE_ONLY.has(id) && !id.startsWith("hreflang-");

/** Language versions fetched only to check their links back, beyond the audited pages. */
const MAX_HREFLANG_TARGETS = 30;

/** Thrown when the home page gives no answer at all: nothing was checked, so nothing can be concluded. */
export class UnreachableError extends Error {
  constructor(readonly url: string, readonly reason: string) {
    super(`${url} did not answer (${reason}). Nothing was checked. Before concluding the site is down, check DNS and try from another network.`);
    this.name = "UnreachableError";
  }
}

/**
 * Thrown when bot protection answered in place of the home page and no page, robots.txt
 * rule or sitemap URL could be read: neither score has anything to stand on. Any of
 * those gives a partial report instead, with the rest marked not measured. Exit code 2,
 * like an unreachable site.
 */
export class BlockedError extends UnreachableError {
  constructor(url: string, readonly vendor: string) {
    super(url, `bot protection (${vendor}) answered every request`);
    this.message = `${url}: bot protection (${vendor}) answered instead of the site, and no page, robots.txt rule or sitemap URL could be read. Neither score could be measured. Search and AI crawlers may still be let through: check Search Console and your server logs, or run geocheck from a network the site allows.`;
    this.name = "BlockedError";
  }
}

export const isLocalHost = (hostname: string): boolean =>
  /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/.test(hostname) || hostname.endsWith(".local");

/** "/index.html" and "/" are the same page. */
const pageKey = (u: string): string => u.replace(/index\.html?$/i, "").replace(/\/$/, "");

function pathKeyOf(url: string): string {
  try {
    const u = new URL(url);
    return pageKey(u.origin + u.pathname);
  } catch {
    return url;
  }
}

function canonicalKeyOf(canonical: string | null, base: string): string | null {
  if (!canonical) return null;
  try {
    const u = new URL(canonical, base);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = "";
    return pageKey(u.href);
  } catch {
    return null;
  }
}

/** Bot protection answering instead of the resource, at any status (a challenge can answer 200). */
const wallOf = (r: FetchResult): string | null => (r.error ? null : detectBotWall(r));

export async function runAudit(options: AuditOptions): Promise<AuditResult> {
  const requested = new URL(options.url);
  const isLocal = isLocalHost(requested.hostname);
  const maxPages = options.maxPages ?? 30;
  const maxCheck = options.maxCheck ?? 200;
  const progress = options.onProgress ?? (() => {});
  const http = createFetcher({
    userAgent: options.userAgent ?? DEFAULT_USER_AGENT,
    timeoutMs: options.timeoutMs ?? 15000,
    fetchImpl: options.fetch,
  });
  const issues: Issue[] = [];

  // Home
  progress("home page");
  const home = await http.get(requested.href);
  if (home.status === 0) throw new UnreachableError(requested.href, home.error ?? "no answer");

  // If the home redirects to another host (apex to www, http to https), that is where
  // the site lives: audit the final origin, or its own canonical and sitemap look "foreign".
  const landed = new URL(home.url || requested.href);
  const rebased = !isLocal && landed.origin !== requested.origin;
  const start = rebased ? landed : requested;
  const origin = start.origin;
  const homeWall = wallOf(home);
  issues.push(...checkHome(home.status, start.href, homeWall));

  // Redirects: http to https, www to apex. Only meaningful on a real domain.
  let redirects: SiteData["redirects"];
  if (!isLocal) {
    progress("redirects");
    const host = start.hostname;
    const altHost = host.startsWith("www.") ? host.slice(4) : `www.${host}`;
    redirects = { http: await http.chain(`http://${host}/`), alt: await http.chain(`https://${altHost}/`), altHost };
    const altLast = redirects.alt.at(-1);
    if (altLast?.status === 0) redirects.note = `${altHost} does not answer (${altLast.error}): fine if it was never advertised`;
    issues.push(...checkRedirects(redirects, host));
  }

  // robots.txt
  progress("robots.txt");
  const robotsRes = await http.get(`${origin}/robots.txt`);
  // A bot challenge in place of robots.txt is neither the file nor its absence.
  const robotsWall = wallOf(robotsRes);
  const robotsReadable = !robotsWall && robotsRes.status === 200 && !/<html/i.test(robotsRes.body.slice(0, 500));
  const robotsParsed = parseRobots(robotsReadable ? robotsRes.body : "");
  const robots: SiteData["robots"] = {
    status: robotsWall || robotsReadable ? robotsRes.status : robotsRes.status === 200 ? 404 : robotsRes.status,
    sitemaps: robotsParsed.sitemaps, ...(robotsWall ? { blocked: robotsWall } : {}),
  };
  if (robotsReadable) robots.raw = robotsRes.body.slice(0, 3000);
  const robotsAbsent = !robotsWall && (robots.status === 404 || robots.status === 410);
  const robotsUnknown = !robotsReadable && !robotsAbsent;
  if (robotsUnknown) robots.note = robotsWall
    ? `robots.txt not read: bot protection (${robotsWall}) answered instead, so crawler rules are unknown, not absent`
    : `robots.txt not read (${robotsRes.error ?? robotsRes.status}): crawler rules are unknown, not absent`;
  const bots = robotsUnknown ? unknownBots() : robotsParsed.bots;
  issues.push(...checkRobots(robots, bots, origin));

  // llms.txt
  const llms = await http.get(`${origin}/llms.txt`);
  const llmsWall = wallOf(llms);
  const llmsTxt: SiteData["llmsTxt"] = llmsWall
    ? { status: llms.status, present: false, blocked: llmsWall }
    : { status: llms.status, present: llms.status === 200 && !/<html/i.test(llms.body.slice(0, 300)) };

  // Sitemap. Locally, robots.txt points to the real domain: read the local copy instead.
  progress("sitemap");
  const toLocal = (u: string) => {
    try {
      const { pathname, search } = new URL(u);
      return origin + pathname + search;
    } catch {
      return u;
    }
  };
  let candidates = robots.sitemaps.length ? robots.sitemaps : [`${origin}/sitemap.xml`, `${origin}/sitemap-index.xml`, `${origin}/sitemap_index.xml`];
  if (isLocal) candidates = candidates.map(toLocal);
  const scope = scopeOf(start);
  const sm = await readSitemaps(http, candidates, scope);
  const smUrls = isLocal ? sm.urls.map(toLocal) : sm.urls;
  const smAlternates = new Map<string, HreflangLink[]>();
  for (const [loc, links] of sm.alternates) {
    const key = urlKey(isLocal ? toLocal(loc) : loc);
    smAlternates.set(key, [...(smAlternates.get(key) ?? []), ...links]);
  }
  /** The three ways to declare language versions are equivalent: read them together. */
  const alternatesOf = (r: FetchResult, head: HreflangLink[]): HreflangLink[] =>
    [...head, ...hreflangFromHeader(r.headers?.get("link")), ...(smAlternates.get(urlKey(r.url)) ?? [])];

  const sitemapStatus: SiteData["sitemapStatus"] = [];
  // Spread the status checks over the sitemap's sections instead of its first entries.
  const toCheck = sampleOrder(smUrls).slice(0, maxCheck);
  for (let i = 0; i < toCheck.length; i += 8) {
    progress(`sitemap URLs ${i + 1}-${Math.min(i + 8, toCheck.length)} of ${toCheck.length}`);
    sitemapStatus.push(...(await Promise.all(toCheck.slice(i, i + 8).map(async (url) => {
      const r = await http.get(url, { redirect: "manual", method: "HEAD" });
      const r2 = r.status === 405 || r.status === 0 ? await http.get(url, { redirect: "manual" }) : r;
      const blocked = wallOf(r2);
      return { url, status: r2.status, location: r2.headers?.get("location") ?? null, ...(blocked ? { blocked } : {}) };
    }))));
  }
  issues.push(...checkSitemap({ count: sm.urls.length, candidates, urls: sm.urls, read: sm.read }, sitemapStatus, { origin, isLocal }));

  // Seed from the sitemap and also follow internal links, within the page limit. Stay under
  // the requested path (example.com/it/ audits /it/) and take one page per section and
  // template in turn, so the sample is not just the first entries of the sitemap.
  let pageUrls = sampleOrder(smUrls.filter((u) => inScope(u, origin, scope)));
  const crawled = !pageUrls.length;
  pageUrls = [start.href, ...pageUrls.filter((u) => pageKey(u) !== pageKey(start.href))];

  const pages: PageResult[] = [];
  const fetched = new Map<string, FetchResult>();
  const sitemapKeys = new Set(smUrls.map(pageKey));
  const seen = new Set<string>();
  const queue = [...pageUrls];
  const discovered = new Set(queue.map(pageKey));
  const canonicalSeen = new Set<string>();
  let consolidated = 0;
  let wall: string | null = homeWall;
  let blockedPages = 0;
  // Behind a bot wall every request gets the same challenge: stop after a few instead of
  // spending the whole page budget on answers that measure nothing.
  while (queue.length && pages.length < maxPages && !(blockedPages >= 3 && pages.every((p) => !p.ok))) {
    const u = queue.shift()!;
    const key = pageKey(u);
    if (seen.has(key)) continue;
    seen.add(key);
    progress(`page ${pages.length + 1}: ${u}`);
    const r = u === start.href ? home : await http.get(u);
    fetched.set(u, r);
    fetched.set(r.url, r);
    // A URL that redirects to a page already audited (a sitemap URL that moved) is not a new page.
    const finalKey = pageKey(r.url);
    if (finalKey !== key) {
      if (seen.has(finalKey)) continue;
      seen.add(finalKey);
    }
    const type = r.headers?.get("content-type") ?? "text/html";
    const blocked = wallOf(r);
    if (blocked || r.status !== 200 || !/html/i.test(type)) {
      wall ??= blocked;
      if (blocked) blockedPages++;
      pages.push(r.error ? { ok: false, url: u, status: r.status, error: r.error }
        : blocked ? { ok: false, url: u, status: r.status, error: `bot protection (${blocked}) answered instead of the page`, blocked }
        : { ok: false, url: u, status: r.status });
      continue;
    }
    if (new URL(r.url).origin !== origin && !isLocal) {
      pages.push({ ok: false, url: u, status: r.status, error: `redirects off-site to ${r.url}` });
      continue;
    }
    const p = parsePage(r.url, r.body, { origin, phonePrefix: options.phonePrefix });
    // A query-string variant of an audited page (?size=25, ?size=50) that declares the same
    // canonical is the same page again. Different paths sharing a canonical stay separate.
    const canonicalKey = canonicalKeyOf(p.canonical, r.url);
    const variantKey = `${pathKeyOf(r.url)} ${canonicalKey}`;
    if (canonicalKey && u !== start.href && canonicalSeen.has(variantKey)) {
      consolidated++;
      continue;
    }
    if (canonicalKey) canonicalSeen.add(variantKey);
    const url = u === start.href ? u : r.url;
    pages.push({ ok: true, url, finalUrl: r.url, status: r.status, ms: r.ms, kb: Math.round(r.body.length / 1024), xRobots: r.headers?.get("x-robots-tag") ?? null,
      inSitemap: sitemapKeys.has(key) || sitemapKeys.has(finalKey), ...p, alternates: alternatesOf(r, p.alternates ?? []) });
    for (const l of p.internal) {
      const linkKey = pageKey(l);
      // Follow only links in scope that search engines may crawl: a cart or login page
      // disallowed in robots.txt is not a page meant to be found.
      if (!discovered.has(linkKey) && (isLocal || inScope(l, origin, scope)) &&
        (!robotsReadable || evaluateRobots(robotsParsed, "Googlebot", l).allowed)) { discovered.add(linkKey); queue.push(l); }
    }
  }

  const ok = pages.filter((p): p is Extract<PageResult, { ok: true }> => p.ok);
  // Behind a wall with no page, robots.txt rule or sitemap URL read, neither score has
  // anything to measure (llms.txt alone is not a GEO score). Anything more is a partial report.
  if (homeWall && !ok.length && !robotsReadable && !robotsAbsent && !sm.urls.length) throw new BlockedError(start.href, homeWall);
  const canonicalTargets = new Map<string, CanonicalTarget>();
  for (const p of ok) {
    issues.push(...checkPage(p, { origin, isLocal, crawled }));
    if (robotsReadable) issues.push(...checkPageRobots(p, robotsParsed));
    if (!p.canonical) continue;
    let targetUrl: URL;
    try { targetUrl = new URL(p.canonical, p.finalUrl); } catch { continue; }
    // Only fetch same-origin HTTP(S) targets. Foreign canonicals are already flagged.
    if (!/^https?:$/.test(targetUrl.protocol) || targetUrl.origin !== origin) continue;
    targetUrl.hash = "";
    const url = targetUrl.href;
    if (!canonicalTargets.has(url)) {
      progress(`canonical target: ${url}`);
      const r = fetched.get(url) ?? await http.get(url);
      const targetWall = wallOf(r);
      if (targetWall) {
        // The wall answered, not the target: unverified (status 0), never "broken".
        canonicalTargets.set(url, { url, status: 0, finalUrl: r.url, noindex: false, error: `bot protection (${targetWall}) answered instead` });
      } else {
        const data = /html/i.test(r.headers?.get("content-type") ?? "text/html") ? parsePage(r.url, r.body, { origin }) : null;
        canonicalTargets.set(url, { url, status: r.status, finalUrl: r.url,
          noindex: hasNoindex(data?.robots ?? null) || hasNoindex(r.headers?.get("x-robots-tag") ?? null),
          ...(r.error ? { error: r.error } : {}) });
      }
    }
    issues.push(...checkCanonicalTarget(p, canonicalTargets.get(url)!));
  }

  // Language versions. Return links need the other page too: reuse the audited ones and
  // fetch a limited number of others on this origin that search engines may crawl.
  const indexable = ok.filter((p) => !hasNoindex(p.robots) && !hasNoindex(p.xRobots));
  // A dev server stands in for the public site its canonicals and sitemap name.
  const publicOrigins = new Set(isLocal ? [...ok.map((p) => p.canonical), ...sm.urls].flatMap((u) => { try { return [new URL(u ?? "").origin]; } catch { return []; } }) : []);
  const localize = (u: string): string => {
    const url = new URL(u);
    return publicOrigins.has(url.origin) ? origin + url.pathname + url.search : u;
  };
  const responses = new Map<string, FetchResult>();
  for (const [u, response] of fetched) {
    const url = alternateUrl(u, u);
    if (url) responses.set(url, response);
  }
  const versionsOf = new Map(indexable.map((p) => [p, (p.alternates ?? []).flatMap((l) => {
    const u = alternateUrl(l.href, p.finalUrl);
    const url = u ? localize(u) : null;
    const self = url && [p.url, p.finalUrl].some((own) => alternateUrl(own, own) === url);
    return url && !self ? [url] : [];
  })]));
  const sameOriginVersions = [...new Set([...versionsOf.values()].flat())].filter((url) => new URL(url).origin === origin);
  const extra = sameOriginVersions.filter((url) => !responses.has(url) &&
    (!robotsReadable || isLocal || evaluateRobots(robotsParsed, "Googlebot", url).allowed)).slice(0, MAX_HREFLANG_TARGETS);
  for (let i = 0; i < extra.length; i += 8) {
    progress(`language versions ${i + 1}-${Math.min(i + 8, extra.length)} of ${extra.length}`);
    await Promise.all(extra.slice(i, i + 8).map(async (url) => { responses.set(url, await http.get(url)); }));
  }
  const hreflangTargets = new Map<string, HreflangTarget>();
  for (const url of sameOriginVersions) {
    const r = responses.get(url);
    if (!r) continue;
    // A bot wall or a rate limit is not proof that the version is broken.
    const unread = Boolean(wallOf(r)) || r.status === 429;
    const data = !unread && r.status === 200 && /html/i.test(r.headers?.get("content-type") ?? "text/html") ? parsePage(r.url, r.body, { origin }) : null;
    hreflangTargets.set(url, { status: unread ? 0 : r.status, finalUrl: r.url,
      noindex: hasNoindex(data?.robots ?? null) || hasNoindex(r.headers?.get("x-robots-tag") ?? null), alternates: alternatesOf(r, data?.alternates ?? []) });
  }
  for (const p of indexable) issues.push(...checkHreflang(p, pathOf(p.url), { localize, targets: hreflangTargets }));
  // Annotations can sit in a sitemap that was not read: then nothing is "missing".
  const sitemapComplete = sm.complete && !sitemapReadUnavailable(sm.read);
  if (sitemapComplete) issues.push(...checkHreflangMissing(indexable));
  const hreflang: SiteData["hreflang"] = {
    annotated: indexable.filter((p) => p.alternates?.length).length,
    checked: [...hreflangTargets.values()].filter((t) => t.status !== 0).length,
    unverified: [...versionsOf].filter(([, urls]) => urls.some((u) => !hreflangTargets.get(u)?.status)).map(([p]) => pathOf(p.url)),
    sitemapComplete,
  };
  const { nap, geo } = summarize(ok, options.phonePrefix);
  issues.push(...checkSiteWide(ok, { nap, geo, llmsTxt }, origin, start.href));

  // PageSpeed Insights (optional, public sites only)
  let pageSpeed: PageSpeed | undefined;
  if (options.pageSpeed && !isLocal) {
    progress("PageSpeed Insights");
    pageSpeed = await runPageSpeed(http, start.href, options.pageSpeedKey);
    issues.push(...checkPageSpeed(pageSpeed));
  }

  const site: SiteData = {
    start: start.href,
    ...(rebased ? { redirectedFrom: requested.href } : {}),
    isLocal,
    date: new Date().toISOString().slice(0, 10),
    home: home.error
      ? { status: home.status, finalUrl: home.url, ms: home.ms, kb: Math.round(home.body.length / 1024), error: home.error }
      : { status: home.status, finalUrl: home.url, ms: home.ms, kb: Math.round(home.body.length / 1024), ...(homeWall ? { blocked: homeWall } : {}) },
    ...(redirects ? { redirects } : {}),
    robots,
    bots,
    llmsTxt,
    sitemap: { read: sm.read, count: sm.urls.length, crawled },
    sitemapStatus,
    ...(wall ? { botWall: wall } : {}),
    coverage: { discovered: discovered.size, audited: pages.length, ...(consolidated ? { consolidated } : {}),
      truncated: queue.some((u) => !seen.has(pageKey(u))), sitemapChecked: sitemapStatus.length, sitemapTruncated: smUrls.length > maxCheck },
    canonicalTargets: [...canonicalTargets.values()],
    hreflang,
    nap,
    geo,
    ...(pageSpeed ? { pageSpeed } : {}),
  };
  const sorted = sortIssues(issues);
  const { scores } = computeDualScore({ issues: sorted, pages, site });
  // With no page read, on-page and local findings were never measured: no score, not 100.
  const unmeasured: Category[] = ok.length ? [] : ["onpage", "local"];
  // AI readiness without pages rests on robots.txt rules and llms.txt: neither read, nothing
  // measured. Behind a wall, llms.txt alone does not make a score (as in GEO).
  if (!ok.length && !robotsReadable && !robotsAbsent && (homeWall || !llmsMeasured(llmsTxt))) unmeasured.push("ai");
  if (site.nap.localBusiness === false && !unmeasured.includes("local")) unmeasured.push("local");
  return {
    site, pages, issues: sorted,
    score: computeScore(sorted.filter((i) => inLegacyScore(i.id)), ok.length, { unmeasured }),
    scores: { seo: scores.seo.value, geo: scores.geo.value },
  };
}

async function runPageSpeed(http: ReturnType<typeof createFetcher>, url: string, key?: string): Promise<PageSpeed> {
  const api = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=" + encodeURIComponent(url) +
    "&strategy=mobile&category=performance&category=seo&category=accessibility" + (key ? `&key=${encodeURIComponent(key)}` : "");
  const r = await http.get(api);
  try {
    const j = JSON.parse(r.body);
    const c = j.lighthouseResult.categories;
    const a = j.lighthouseResult.audits;
    return {
      performance: Math.round(c.performance.score * 100),
      seo: Math.round(c.seo.score * 100),
      accessibility: Math.round(c.accessibility.score * 100),
      lcp: a["largest-contentful-paint"]?.displayValue,
      cls: a["cumulative-layout-shift"]?.displayValue,
      tbt: a["total-blocking-time"]?.displayValue,
    };
  } catch {
    // 429 without a key is common: "not measured", never a bad score.
    return { error: `PageSpeed not available (status ${r.status}${r.error ? ", " + r.error : ""})` };
  }
}
