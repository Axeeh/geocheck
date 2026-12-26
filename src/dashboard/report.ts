import { ADVICE, getAdvice } from "../advice.js";
import { hasNoindex, isBusinessType, isContentPage, llmsMeasured, pathOf, sitemapReadUnavailable } from "../checks.js";
import { baseRule, computeDualScore, ruleImpact, SCORE_KINDS } from "../dual-score.js";
import { pageLanguages } from "../hreflang.js";
import { BOTS, CLASSIC_SEARCH } from "../robots.js";
import type { AuditResult, Severity } from "../types.js";
import type { CheckOutcome, DashboardReport, Finding, PageSummary, Text } from "./contract.js";

const SEVERITY: Record<Severity, number> = { high: 0, medium: 1, low: 2, info: 3 };
const maxGain = ({ impact }: Finding) => Math.max(impact.seo?.gain ?? 0, impact.geo?.gain ?? 0);

const OBSERVATIONAL_PILLARS: Readonly<Record<string, CheckOutcome["pillar"]>> = {
  "ai-training-blocked": { geo: "access" },
  "user-fetch-restricted": { geo: "access" },
  "page-noindex": { seo: "crawl" },
  "canonical-target-unverified": { seo: "crawl" },
  "self-rating": { seo: "onpage" },
  pagespeed: { seo: "technical" },
};

function checkOutcomes({ site, pages }: AuditResult, failed: Set<string>): CheckOutcome[] {
  const ok = pages.filter((page) => page.ok);
  const content = ok.filter(isContentPage);
  const business = ok.flatMap((page) => page.jsonld.filter((item) => isBusinessType(item.type)));
  const bots = new Map(site.bots.map((bot) => [bot.name, bot.status]));
  const robotRulesKnown = !site.robots.blocked && [200, 404, 410].includes(site.robots.status);
  const targets = site.canonicalTargets ?? [];
  const canonicalUrls = new Set(targets.map((target) => target.url));
  const alternateTargets = ok.some((page) => {
    if (!page.canonical) return false;
    try {
      const self = new URL(page.finalUrl);
      self.hash = "";
      const target = new URL(page.canonical, self);
      target.hash = "";
      return self.href !== target.href && canonicalUrls.has(target.href);
    } catch { return false; }
  });
  const noHtml = ok.length ? undefined : "No HTML pages could be read.";
  const local = site.isLocal ? "Requires a public site address." : undefined;
  const noRobots = robotRulesKnown ? undefined : "Robots.txt rules could not be read.";
  const noCanonicalTargets = targets.length ? undefined : "No same-origin canonical targets were checked.";
  const canonicalUnavailable = targets.some((target) => target.status === 0) ? "A canonical target did not respond." : undefined;
  const sitemapUnavailable = sitemapReadUnavailable(site.sitemap.read);
  const noSitemapChecks = !site.sitemapStatus.length ? "No sitemap URL responses were checked."
    : site.sitemapStatus.some((s) => s.blocked) ? "Bot protection answered some sitemap URL checks." : undefined;
  const httpBlocked = site.redirects?.http.some((h) => h.blocked) ? "Bot protection answered the HTTP address." : undefined;
  const homeBlocked = site.home.blocked ? "Bot protection answered instead of the home page." : undefined;
  const noBusiness = business.length ? undefined : "No business or organization markup was detected.";
  const incompleteHreflang = !site.hreflang?.sitemapComplete ? "Sitemap coverage was incomplete." : undefined;
  const noHreflang = incompleteHreflang ?? (site.hreflang?.annotated ? undefined : "No hreflang links were declared.");
  const hreflangTargets = noHreflang ?? (site.hreflang?.unverified.length ? "Some language versions were not verified."
    : site.hreflang?.checked ? undefined : "No language versions on this site address were checked.");
  const languages = pageLanguages(ok.filter((page) => !hasNoindex(page.robots) && !hasNoindex(page.xRobots)));
  const psi = site.pageSpeed?.performance;
  const notes: Record<string, string | undefined> = {
    "home-status": homeBlocked,
    "http-not-https": local ?? httpBlocked ?? (site.redirects?.http.length ? undefined : "No HTTP redirects were checked."),
    "redirect-chain": local ?? httpBlocked ?? (site.redirects?.http.length ? undefined : "No HTTP redirects were checked."),
    "duplicate-host": local ?? (site.redirects?.alt.some((h) => h.blocked) ? "Bot protection answered on the alternate host."
      : site.redirects?.alt.at(-1)?.status ? undefined : "The alternate host did not respond."),
    "robots-missing": noRobots,
    "robots-no-sitemap": site.robots.status === 200 && !site.robots.blocked ? undefined : "A readable robots.txt is needed to check its Sitemap line.",
    "search-bot-blocked": noRobots ?? ([...CLASSIC_SEARCH].every((bot) => bots.has(bot) && bots.get(bot) !== "unknown") ? undefined : "Crawler verdicts unavailable."),
    "sitemap-missing": sitemapUnavailable && !site.sitemap.count ? "The sitemap could not be verified." : undefined,
    "sitemap-foreign-urls": local ?? (site.sitemap.count ? undefined : "No sitemap URLs could be read."),
    "sitemap-url-redirect": noSitemapChecks ?? (site.sitemapStatus.some((s) => !s.status) ? "A sitemap URL did not respond." : undefined),
    // Local rules do not apply to a site that declares no local business.
    "no-click-to-call": site.nap.localBusiness === false ? "The site does not declare a local business." : undefined,
    "sitemap-url-error": noSitemapChecks,
    "noindex-in-sitemap": ok.some((page) => page.inSitemap ?? !site.sitemap.crawled) ? undefined : "No pages in the sitemap were read.",
    "page-noindex": ok.some((page) => !(page.inSitemap ?? !site.sitemap.crawled)) ? undefined : "No pages outside the sitemap were read.",
    "title-long": ok.some((page) => page.title) ? undefined : "No page titles could be measured.",
    "title-short": ok.some((page) => page.title) ? undefined : "No page titles could be measured.",
    "title-duplicate": ok.length >= 2 ? undefined : "At least two pages are needed for a duplicate check.",
    "description-duplicate": ok.length >= 2 ? undefined : "At least two pages are needed for a duplicate check.",
    "description-length": ok.some((page) => page.description) ? undefined : "No descriptions could be measured.",
    "canonical-invalid": ok.some((page) => page.canonical) ? undefined : "No canonical links were declared.",
    "canonical-foreign": local ?? (ok.some((page) => page.canonical) ? undefined : "No canonical links were declared."),
    "canonical-target-error": noCanonicalTargets ?? canonicalUnavailable,
    "canonical-target-redirect": noCanonicalTargets ?? canonicalUnavailable,
    "canonical-target-noindex": noCanonicalTargets ?? canonicalUnavailable ?? (alternateTargets ? undefined : "No canonical links to another same-origin page were checked."),
    "canonical-target-unverified": noCanonicalTargets,
    ...Object.fromEntries(["invalid-code", "invalid-url", "conflict", "self-missing", "canonical-conflict", "lang-mismatch"].map((id) => [`hreflang-${id}`, noHreflang])),
    ...Object.fromEntries(["target-error", "target-redirect", "target-noindex", "no-return"].map((id) => [`hreflang-${id}`, hreflangTargets])),
    "hreflang-missing": incompleteHreflang ?? (languages.length > 1 ? undefined : "The audited indexable pages declare fewer than two languages."),
    "og-image-relative": ok.some((page) => page.og.image) ? undefined : "No social preview images were declared.",
    "heading-skip": ok.some((page) => page.contentSignals) ? undefined : "Heading levels were not collected.",
    "img-alt-missing": ok.some((page) => page.imgCount > 0) ? undefined : "No images were found.",
    "jsonld-invalid": ok.some((page) => page.jsonld.length) ? undefined : "No JSON-LD was found.",
    "jsonld-missing-home": ok.some((page) => page.url === site.start) ? undefined : "The home page HTML could not be read.",
    "entity-split": noBusiness,
    "self-rating": noBusiness,
    "same-as-missing": noBusiness ?? (business.every((item) => item.sameAs !== undefined) ? undefined : "Organization profile links were not collected."),
    "no-dates": content.length && content.every((page) => page.contentSignals) ? undefined : "No dated-content check was available for the sampled pages.",
    "no-author": ok.some((page) => page.contentSignals?.article) ? undefined : "No article-like pages were detected.",
    "citation-url-invalid": ok.some((page) => page.contentSignals?.citationLinks) ? undefined : "No quotation source URLs were declared with cite attributes.",
    "no-structured-content": content.some((page) => page.contentSignals) ? undefined : "No eligible content pages were measured.",
    "nosnippet": ok.some((page) => page.contentSignals) ? undefined : "Full snippet restrictions were not collected.",
    "llms-txt-missing": llmsMeasured(site.llmsTxt) ? undefined : "The llms.txt response could not be verified.",
    "phone-mismatch": site.nap.phonesInLinks.length && site.nap.phonesInJsonLd.length ? undefined : "Both clickable and structured phone numbers are needed for comparison.",
    pagespeed: local ?? (psi !== undefined ? undefined : site.pageSpeed?.error ?? "Run with PageSpeed enabled to measure mobile performance."),
  };
  const outcomes: CheckOutcome[] = [];
  const add = (key: string, note?: string, title?: Text) => {
    if (failed.has(key)) return;
    const rule = baseRule(key);
    const impact = ruleImpact(key);
    const pillar: CheckOutcome["pillar"] = { ...OBSERVATIONAL_PILLARS[rule] };
    for (const kind of SCORE_KINDS) if (impact[kind]) pillar[kind] = impact[kind].pillar;
    outcomes.push({
      rule: key,
      title: title ?? getAdvice(key, rule).passedTitle,
      status: note ? "not-measured" : "passed",
      kinds: SCORE_KINDS.filter((kind) => pillar[kind] !== undefined),
      pillar,
      ...(note ? { note } : {}),
    });
  };

  const usesPages = /^(title-|description-|canonical-|page-noindex$|noindex-in-sitemap$|viewport-|lang-|hreflang-|og-image-|h1-|heading-|img-|thin-|jsonld-|html-|self-rating$|js-rendered-|nosnippet$|entity-|same-as-|no-(question|answer|author|dates|structured|click)|phone-)/;
  for (const rule of Object.keys(ADVICE)) {
    if (rule.startsWith("pagespeed-") || ["ai-bot-blocked", "page-bot-blocked", "user-fetch-restricted", "ai-training-blocked"].includes(rule)) continue;
    add(rule, notes[rule] ?? (usesPages.test(rule) ? noHtml : undefined));
  }
  if (!failed.has("pagespeed-poor") && !failed.has("pagespeed-average")) {
    add("pagespeed", notes.pagespeed, { en: "Mobile performance (PageSpeed)", it: "Velocità su telefono (PageSpeed)" });
  }
  for (const [bot, kind] of BOTS) {
    const verdict = bots.get(bot);
    const note = noRobots ?? (!verdict || verdict === "unknown" ? "Crawler verdict unavailable." : undefined);
    if (kind === "training") add(`ai-training-blocked:${bot}`, note);
    if (kind === "user") add(`user-fetch-restricted:${bot}`, note);
    if (kind !== "search") continue;
    if (!CLASSIC_SEARCH.has(bot)) add(`ai-bot-blocked:${bot}`, note);
    add(`page-bot-blocked:${bot}`, note ?? (verdict === "blocked" ? "A site-wide block covers the audited URLs." : noHtml));
  }
  return outcomes;
}

function reportNotes({ site, pages }: AuditResult): Text[] {
  const notes: Text[] = [];
  if (site.coverage?.truncated || site.coverage?.sitemapTruncated) notes.push({
    en: "The audit reached a page or sitemap limit and covers a sample of the site.",
    it: "Il controllo ha raggiunto il limite di pagine o di indirizzi della mappa e copre solo un campione del sito.",
  });
  if (pages.some((p) => !p.ok)) notes.push({
    en: "Some URLs could not be read as HTML and do not have page scores.",
    it: "Alcuni indirizzi non hanno restituito HTML leggibile, quindi non hanno punteggi per pagina.",
  });
  if (site.botWall) notes.push({
    en: `Bot protection (${site.botWall}) answered instead of some or all pages. Scores cover only what could be read; checks behind it are marked not measured.`,
    it: `Una protezione anti-bot (${site.botWall}) ha risposto al posto di alcune o tutte le pagine. I punteggi riguardano solo ciò che è stato letto; i controlli bloccati sono segnati come non misurati.`,
  });
  if (site.isLocal) notes.push({
    en: "The audit used a local address. Checks that need the public address were skipped.",
    it: "Il controllo ha usato un indirizzo locale. I controlli che richiedono l'indirizzo pubblico sono stati saltati.",
  });
  if (!site.isLocal && site.pageSpeed?.performance === undefined) notes.push(site.pageSpeed
    ? { en: "PageSpeed did not return a mobile performance score.", it: "PageSpeed non ha restituito un punteggio di velocità su telefono." }
    : { en: "PageSpeed was skipped. Enable it to measure mobile performance.", it: "Il controllo PageSpeed è stato saltato. Attivalo per misurare la velocità su telefono." });
  if (site.robots.blocked || ![200, 404, 410].includes(site.robots.status)) notes.push({
    en: "The audit could not determine crawler access rules from robots.txt.",
    it: "Il controllo non ha potuto rilevare le regole di accesso dal file robots.txt.",
  });
  return notes;
}

type ReportMeta = Pick<DashboardReport, "id" | "target" | "targetKind" | "createdAt" | "durationMs">;

export function toDashboardReport(audit: AuditResult, meta: ReportMeta): DashboardReport {
  const { findings: grouped, scores, perPage } = computeDualScore(audit);
  const paths = new Set(audit.pages.map((page) => pathOf(page.url)));
  const findings: Finding[] = grouped.map(({ key, issues, impact }) => {
    const rule = baseRule(key);
    const { severity, category, scope } = issues[0];
    const { passedTitle: _passedTitle, ...advice } = getAdvice(key, rule);
    const locations = issues.flatMap(({ where }) => {
      if (!where) return [];
      if (scope === "page") return [where];
      if (rule === "title-duplicate" || rule === "description-duplicate") return where.split(", ").filter((p) => paths.has(p));
      return [];
    });
    return { key, rule, severity, category, scope, ...advice, messages: issues.map((issue) => issue.message), where: [...new Set(locations)], impact };
  });
  findings.sort((a, b) => maxGain(b) - maxGain(a) || SEVERITY[a.severity] - SEVERITY[b.severity] || a.key.localeCompare(b.key));
  const checks = checkOutcomes(audit, new Set(findings.map((f) => f.key)));
  for (const kind of SCORE_KINDS) {
    for (const pillar of scores[kind].pillars) {
      pillar.passed = checks.filter((check) => check.status === "passed" && check.pillar[kind] === pillar.id).map((check) => check.rule);
    }
  }
  const pages = audit.pages.map((p): PageSummary => {
    const path = pathOf(p.url);
    const references = findings.filter((f) => f.where.includes(path)).map((f) => f.key);
    const common = { url: p.url, path, status: p.status, findings: references };
    if (!p.ok) return { ...common, ok: false, title: null, words: 0, seo: null, geo: null, jsonldTypes: [], answerBlocks: 0, questionHeadings: 0 };
    return {
      ...common, ok: true, title: p.title, words: p.words, ...perPage.get(path)!,
      ...(p.inSitemap === undefined ? {} : { inSitemap: p.inSitemap }),
      jsonldTypes: [...new Set(p.jsonld.flatMap((item) => item.type?.split(",").filter((type) => type && type !== "?") ?? []))],
      answerBlocks: p.answerBlocks, questionHeadings: p.questionHeadings.length,
    };
  });
  return { version: 1, ...meta, scores, findings, checks, pages, notes: reportNotes(audit), audit };
}
