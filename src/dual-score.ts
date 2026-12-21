import { llmsMeasured, pathOf, sortIssues } from "./checks.js";
import { CLASSIC_SEARCH } from "./robots.js";
import type { Finding, Pillar, Score, ScoreKind, Text } from "./dashboard/contract.js";
import { pageScale } from "./score.js";
import type { AuditResult, Issue, SiteData } from "./types.js";

type SeoPillar = "crawl" | "onpage" | "technical" | "local";
type GeoPillar = "access" | "entity" | "content" | "trust" | "signals";
type RuleImpact = { seo?: { pillar: SeoPillar; weight: number }; geo?: { pillar: GeoPillar; weight: number } };

const seo = (pillar: SeoPillar, weight: number): RuleImpact => ({ seo: { pillar, weight } });
const geo = (pillar: GeoPillar, weight: number): RuleImpact => ({ geo: { pillar, weight } });
const both = (s: SeoPillar, sWeight: number, g: GeoPillar, gWeight: number): RuleImpact =>
  ({ ...seo(s, sWeight), ...geo(g, gWeight) });

export const RULE_IMPACT: Readonly<Record<string, RuleImpact>> = {
  "home-status": both("crawl", 65, "access", 65),
  // Not measured: the wall answered, not the site.
  "bot-protection": {},
  "http-not-https": seo("technical", 18),
  "redirect-chain": seo("technical", 5),
  "duplicate-host": seo("crawl", 12),
  "robots-missing": seo("crawl", 4),
  "robots-unavailable": both("crawl", 8, "access", 8),
  "page-bot-blocked": geo("access", 20),
  "user-fetch-restricted": {},
  "robots-no-sitemap": seo("crawl", 3),
  "search-bot-blocked": both("crawl", 30, "access", 20),
  "sitemap-missing": seo("crawl", 10),
  "sitemap-foreign-urls": seo("crawl", 14),
  "sitemap-url-redirect": seo("crawl", 8),
  "sitemap-url-error": seo("crawl", 14),
  "page-noindex": {},
  "noindex-in-sitemap": both("crawl", 24, "access", 12),
  "title-missing": seo("onpage", 20),
  "title-long": seo("onpage", 3),
  "title-short": seo("onpage", 3),
  "title-duplicate": seo("onpage", 9),
  "description-missing": seo("onpage", 10),
  "description-length": seo("onpage", 3),
  "description-duplicate": seo("onpage", 6),
  "canonical-missing": seo("onpage", 9),
  "canonical-foreign": seo("crawl", 25),
  "canonical-target-error": seo("crawl", 20),
  "canonical-target-noindex": seo("crawl", 20),
  "canonical-target-redirect": seo("crawl", 8),
  "canonical-target-unverified": {},
  "canonical-invalid": seo("crawl", 20),
  "viewport-missing": seo("technical", 23),
  "lang-missing": seo("onpage", 3),
  "hreflang-canonical-conflict": seo("crawl", 16),
  "hreflang-invalid-code": seo("onpage", 6),
  "hreflang-invalid-url": seo("onpage", 6),
  "hreflang-conflict": seo("onpage", 6),
  "hreflang-self-missing": seo("onpage", 5),
  "hreflang-no-return": seo("onpage", 6),
  "hreflang-target-error": seo("onpage", 6),
  "hreflang-target-noindex": seo("onpage", 6),
  "hreflang-target-redirect": seo("onpage", 3),
  "hreflang-lang-mismatch": seo("onpage", 3),
  "hreflang-missing": seo("onpage", 3),
  "og-image-missing": seo("onpage", 2),
  "og-image-relative": seo("onpage", 2),
  "h1-missing": seo("onpage", 10),
  "h1-multiple": seo("onpage", 3),
  "heading-skip": seo("onpage", 4),
  "img-alt-missing": seo("onpage", 8),
  "thin-content": both("onpage", 8, "content", 16),
  "jsonld-invalid": both("onpage", 8, "entity", 16),
  "html-heavy": seo("technical", 7),
  "pagespeed-poor": seo("technical", 26),
  "pagespeed-average": seo("technical", 12),
  "self-rating": {},
  "ai-bot-blocked": geo("access", 25),
  "ai-training-blocked": {},
  "js-rendered-content": both("technical", 12, "access", 30),
  "nosnippet": geo("access", 22),
  "jsonld-missing-home": geo("entity", 22),
  "entity-split": geo("entity", 16),
  "same-as-missing": geo("entity", 8),
  "no-question-headings": geo("content", 8),
  "no-answer-blocks": geo("content", 15),
  "no-structured-content": geo("content", 7),
  "no-dates": geo("trust", 12),
  "no-author": geo("trust", 16),
  "citation-url-invalid": geo("trust", 7),
  "llms-txt-missing": geo("signals", 10),
  "phone-mismatch": both("local", 20, "entity", 12),
  "no-click-to-call": seo("local", 20),
};

const pillar = (id: string, weight: number, label: Text, description: Text) => ({ id, weight, label, description });
const PILLARS = {
  seo: [
    pillar("crawl", 0.35, { en: "Crawl & index", it: "Scansione e indicizzazione" },
      { en: "Can search engines find and read the pages you want in search?", it: "I motori di ricerca riescono a trovare e leggere le pagine che vuoi far comparire?" }),
    pillar("onpage", 0.30, { en: "On-page", it: "Contenuti e struttura" },
      { en: "How clearly does each page describe its topic?", it: "Quanto chiaramente ogni pagina presenta il suo argomento?" }),
    pillar("technical", 0.25, { en: "Technical", it: "Aspetti tecnici" },
      { en: "Are the pages secure, lightweight and ready for phones?", it: "Le pagine sono sicure, leggere e adatte ai telefoni?" }),
    pillar("local", 0.10, { en: "Local", it: "Ricerca locale" },
      { en: "Are contact details consistent and easy to use?", it: "I recapiti sono coerenti e facili da usare?" }),
  ],
  geo: [
    pillar("access", 0.35, { en: "Access", it: "Accesso" },
      { en: "Can answer engines fetch and read the content?", it: "I motori di risposta riescono a raggiungere e leggere i contenuti?" }),
    pillar("entity", 0.25, { en: "Identity", it: "Identità" },
      { en: "Does the site describe its organization and contact details consistently?", it: "Il sito descrive l'organizzazione e i suoi recapiti in modo coerente?" }),
    pillar("content", 0.25, { en: "Content", it: "Contenuti" },
      { en: "Can readers find clear, self-contained answers?", it: "Chi legge riesce a trovare risposte chiare e comprensibili da sole?" }),
    pillar("trust", 0.12, { en: "Attribution", it: "Autori, date e fonti" },
      { en: "Can readers identify authors, content dates and declared sources for quotations?", it: "Chi legge può risalire agli autori, alle date e alle fonti dichiarate per le citazioni?" }),
    pillar("signals", 0.03, { en: "Optional signals", it: "Segnali facoltativi" },
      { en: "Does the site provide an optional llms.txt guide?", it: "Il sito mette a disposizione una guida facoltativa llms.txt?" }),
  ],
} satisfies Record<ScoreKind, Omit<Pillar, "score" | "findings" | "passed">[]>;

export const SCORE_KINDS = ["seo", "geo"] as const;
export const baseRule = (key: string): string => key.split(":", 1)[0];

export function ruleImpact(key: string): RuleImpact {
  const rule = baseRule(key);
  if (rule === "page-bot-blocked" && CLASSIC_SEARCH.has(key.slice(rule.length + 1))) {
    return both("crawl", 24, "access", 14);
  }
  return Object.hasOwn(RULE_IMPACT, rule) ? RULE_IMPACT[rule] : {};
}

function groupIssues(issues: Issue[]): Map<string, Issue[]> {
  const groups = new Map<string, Issue[]>();
  for (const issue of sortIssues(issues)) {
    const group = groups.get(issue.id);
    if (group) group.push(issue);
    else groups.set(issue.id, [issue]);
  }
  return groups;
}

interface ScoredFinding {
  key: string;
  issues: Issue[];
  impact: Finding["impact"];
}

/** Pillars measured only on page content: with no page read they are not measured, never 100. */
const PAGE_PILLARS: Record<ScoreKind, string[]> = { seo: ["onpage", "technical", "local"], geo: ["entity", "content", "trust"] };

type ScoredSite = Partial<Pick<SiteData, "nap" | "home" | "robots" | "sitemap" | "llmsTxt">>;

/**
 * Pillars left out of a score: nothing measured them (no page could be read, bot
 * protection answered instead of the home page, robots.txt or llms.txt) or they do not
 * apply (Local on a site that does not declare a local business). Fields missing from
 * an older report keep the pillar measured.
 */
export function unmeasuredPillars(okPages: number, site?: ScoredSite): Record<ScoreKind, string[]> {
  const out: Record<ScoreKind, string[]> = { seo: okPages ? [] : [...PAGE_PILLARS.seo], geo: okPages ? [] : [...PAGE_PILLARS.geo] };
  if (site?.nap?.localBusiness === false && !out.seo.includes("local")) out.seo.push("local");
  const homeRead = !site?.home?.blocked;
  const robotsKnown = !site?.robots || (!site.robots.blocked && [200, 404, 410].includes(site.robots.status));
  if (!okPages && !homeRead && !robotsKnown && !site?.sitemap?.count) out.seo.push("crawl");
  if (!okPages && !homeRead && !robotsKnown) out.geo.push("access");
  if (site?.llmsTxt && !llmsMeasured(site.llmsTxt)) out.geo.push("signals");
  // Optional signals alone are not a GEO score: with every other pillar unmeasured, none is.
  const geoLeft = PILLARS.geo.filter((d) => !out.geo.includes(d.id));
  if (geoLeft.length === 1 && geoLeft[0].id === "signals") out.geo.push("signals");
  return out;
}

const pillarScore = (penalty: number): number => Math.max(0, Math.round(100 - penalty));
/** Weighted mean of the measured pillars, their weights rescaled to add up to 1; null when none was measured. */
const valueOf = (pillars: { score: number; weight: number; measured?: boolean }[]): number | null => {
  const measured = pillars.filter((p) => p.measured !== false);
  const weight = measured.reduce((sum, p) => sum + p.weight, 0);
  return weight ? Math.round(measured.reduce((sum, p) => sum + p.score * p.weight, 0) / weight) : null;
};

function scoreIssues(issues: Issue[], pageCount: number, unmeasured: Record<ScoreKind, string[]>, onePage = false) {
  const findings: ScoredFinding[] = [];
  for (const [key, list] of groupIssues(issues)) {
    // A page's own score charges each rule its plain weight; the site score scales it by spread.
    const scale = list[0].scope === "site" || onePage ? 1 : pageScale(new Set(list.map((i) => i.where)).size, pageCount);
    const impact: Finding["impact"] = {};
    for (const kind of SCORE_KINDS) {
      const rule = ruleImpact(key)[kind];
      if (!rule || (key === "robots-unavailable" && list[0].severity === "info")) continue;
      // Quarters are exactly representable and sum identically in any finding order.
      impact[kind] = { pillar: rule.pillar, penalty: Math.round(rule.weight * scale * 4) / 4, gain: 0 };
    }
    findings.push({ key, issues: list, impact });
  }
  const getScore = (kind: ScoreKind): Score => {
    const measuredWeight = PILLARS[kind].filter((d) => !unmeasured[kind].includes(d.id)).reduce((sum, d) => sum + d.weight, 0);
    const pillars: Pillar[] = PILLARS[kind].map((definition) => {
      const affected = findings.filter((f) => f.impact[kind]?.pillar === definition.id);
      const total = affected.reduce((sum, f) => sum + f.impact[kind]!.penalty, 0);
      const measured = !unmeasured[kind].includes(definition.id);
      // A pillar left out of the score cannot give points back.
      const share = measured && measuredWeight ? definition.weight / measuredWeight : 0;
      for (const f of affected) {
        const impact = f.impact[kind]!;
        const recovered = Math.min(100, total) - Math.min(100, total - impact.penalty);
        impact.gain = Math.round(recovered * Math.round(share * 1000) / 100) / 10;
      }
      return { ...definition, score: pillarScore(total), ...(measured ? {} : { measured: false }), findings: affected.map((f) => f.key), passed: [] };
    });
    const value = valueOf(pillars);
    const band: Score["band"] = value === null ? "unmeasured" : value >= 90 ? "excellent" : value >= 75 ? "good" : value >= 50 ? "fair" : "poor";
    const counted = pillars.filter((p) => p.measured !== false);
    const weakest = counted.length ? counted.reduce((worst, p) => (100 - p.score) * p.weight > (100 - worst.score) * worst.weight ? p : worst) : null;
    const summary: Text = !weakest
      ? { en: "Nothing in this score could be measured.", it: "Niente di questo punteggio è stato misurato." }
      : weakest.score === 100
      ? { en: "Measured findings did not lower this score.", it: "Nessuno dei problemi rilevati ha abbassato questo punteggio." }
      : { en: `${weakest.label.en} accounts for the largest loss of points.`, it: `La voce «${weakest.label.it}» pesa di più sul punteggio.` };
    return { kind, value, band, pillars, summary };
  };
  return { scores: { seo: getScore("seo"), geo: getScore("geo") }, findings };
}

/** Separate SEO and GEO scores, grouped issue impacts, and page-only scores by path. */
export function computeDualScore({ issues, pages, site }: Pick<AuditResult, "issues" | "pages"> & { site?: ScoredSite }) {
  const ok = pages.filter((page) => page.ok);
  const result = scoreIssues(issues, ok.length, unmeasuredPillars(ok.length, site));
  const perPage = new Map<string, Record<ScoreKind, number>>();
  for (const page of ok) {
    const path = pathOf(page.url);
    const { scores } = scoreIssues(issues.filter((i) => i.scope === "page" && i.where === path), 1, unmeasuredPillars(1, site), true);
    // A page that was read always measures its page pillars, so both values exist.
    perPage.set(path, { seo: scores.seo.value ?? 0, geo: scores.geo.value ?? 0 });
  }
  return { ...result, perPage };
}
