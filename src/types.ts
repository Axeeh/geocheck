export type Severity = "high" | "medium" | "low" | "info";

/** crawl = can engines reach and index it; onpage = head and markup basics; ai = can answer engines read and cite it; local = contact and business signals. */
export type Category = "crawl" | "onpage" | "ai" | "local";

/** A page-scoped issue is weighted by how many pages it affects; a site-scoped one counts once. */
export type Scope = "site" | "page";

export interface Issue {
  /** Stable rule id, documented in docs/checks.md. */
  id: string;
  severity: Severity;
  category: Category;
  scope: Scope;
  message: string;
  /** Page path, file or area the issue was measured on. */
  where?: string;
}

export interface FetchResult {
  status: number;
  url: string;
  headers?: Headers;
  body: string;
  ms: number;
  error?: string;
}

export interface Hop {
  url: string;
  status: number;
  error?: string;
  /** Bot protection (vendor name) answered instead of the site: the hop says nothing about the site. */
  blocked?: string;
}

export type BotKind = "search" | "training" | "user";
export type BotStatus = "allowed" | "partial" | "blocked" | "unknown";

export interface BotVerdict {
  name: string;
  kind: BotKind;
  status: BotStatus;
  /** The robots.txt group that applies, or why none does. */
  group: string;
}

export interface JsonLdItem {
  type?: string;
  id?: string | null;
  telephone?: string | null;
  hasAddress?: boolean;
  hasOpeningHours?: boolean;
  hasRating?: boolean;
  sameAs?: number;
  hasDate?: boolean;
  hasAuthor?: boolean;
  error?: string;
}

/** One declared language version. The href is kept as written. */
export interface HreflangLink {
  hreflang: string;
  href: string;
  source: "html" | "header" | "sitemap";
}

export interface PageData {
  title: string | null;
  titleLen: number;
  description: string | null;
  descriptionLen: number;
  canonical: string | null;
  robots: string | null;
  viewport: boolean;
  lang: string | null;
  icon: boolean;
  hreflang: string[];
  /** hreflang annotations from the head, the Link header and the sitemap. Older JSON reports omit them. */
  alternates?: HreflangLink[];
  og: { title: string | null; description: string | null; url: string | null; image: string | null };
  twitterCard: string | null;
  h1: string[];
  outline: string[];
  questionHeadings: string[];
  /** First paragraphs after an H2/H3 that are 40-60 words long: quotable on their own. */
  answerBlocks: number;
  nearAnswerBlocks: number;
  blocksMeasured: number;
  words: number;
  scripts: number;
  imgCount: number;
  imgNoAlt: string[];
  jsonld: JsonLdItem[];
  tel: string[];
  mail: string[];
  whatsapp: boolean;
  internal: string[];
  /** Additional measurements used by the dashboard checks. */
  contentSignals?: {
    snippetRestricted: boolean;
    noSnippetWords: number;
    headingSkip: string | null;
    article: boolean;
    listing?: boolean;
    dated: boolean;
    attributed: boolean;
    hasListOrTable: boolean;
    citationLinks: number;
    invalidCitationLinks: number;
  };
}

export type PageResult =
  | { ok: false; url: string; status: number; error?: string; blocked?: string }
  | ({ ok: true; url: string; status: number; finalUrl: string; ms: number; kb: number; xRobots: string | null; inSitemap?: boolean } & PageData);

export interface CanonicalTarget {
  url: string;
  status: number;
  finalUrl: string;
  noindex: boolean;
  error?: string;
}

export interface PageSpeed {
  performance?: number;
  seo?: number;
  accessibility?: number;
  lcp?: string;
  cls?: string;
  tbt?: string;
  error?: string;
}

export interface SiteData {
  /** The origin actually audited: the home page's final URL when it redirects to another host. */
  start: string;
  /** The URL that was asked for, when it redirected to another host. */
  redirectedFrom?: string;
  isLocal: boolean;
  date: string;
  home: { status: number; finalUrl: string; ms: number; kb: number; error?: string; blocked?: string };
  redirects?: { http: Hop[]; alt: Hop[]; altHost: string; note?: string };
  /** `blocked`: bot protection answered instead of robots.txt, so the rules are unknown. */
  robots: { status: number; sitemaps: string[]; raw?: string; note?: string; blocked?: string };
  bots: BotVerdict[];
  llmsTxt: { status: number; present: boolean; blocked?: string };
  sitemap: { read: Hop[]; count: number; crawled: boolean };
  sitemapStatus: { url: string; status: number; location: string | null; blocked?: string }[];
  /** Bot protection seen in place of the site's own pages (vendor name), so those pages were not measured. */
  botWall?: string;
  /** Audit sampling limits, not proof that every page on the site was discovered. */
  coverage?: { discovered: number; audited: number; truncated: boolean; sitemapChecked: number; sitemapTruncated: boolean;
    /** Sampled URLs skipped because they declare an already audited page as canonical. */
    consolidated?: number };
  canonicalTargets?: CanonicalTarget[];
  /** Language versions: pages with annotations, versions read, and pages (paths) with a same-origin version that could not be read. */
  hreflang?: { annotated: number; checked: number; unverified: string[]; sitemapComplete: boolean };
  nap: { phonesInLinks: string[]; phonesInJsonLd: string[]; emails: string[]; whatsapp: boolean; localBusiness?: boolean };
  geo: { questionHeadings: number; answerBlocks: number; nearAnswerBlocks: number; blocksMeasured: number };
  pageSpeed?: PageSpeed;
}

export interface ScoreCard {
  overall: number;
  /** null: nothing in that category could be measured, or it does not apply (Local on a site that is not a local business). */
  categories: Record<Category, number | null>;
}

export interface AuditResult {
  site: SiteData;
  pages: PageResult[];
  issues: Issue[];
  score: ScoreCard;
  /** Separate dashboard scores. Older JSON baselines omit them. */
  scores?: { seo: number | null; geo: number | null };
  comparison?: AuditComparison;
}

export interface AuditComparison {
  before: { url: string; date: string };
  after: { url: string; date: string };
  scoreDelta: ScoreCard;
  added: Issue[];
  resolved: Issue[];
  unchanged: Issue[];
  changed: { before: Issue; after: Issue }[];
  /** A finding absent in a smaller or failed sample is not a confirmed fix. */
  unverified: Issue[];
  warnings: string[];
}

export interface AuditOptions {
  url: string;
  /** Pages to parse (default 30). */
  maxPages?: number;
  /** Sitemap URLs to status-check (default 200). */
  maxCheck?: number;
  /** Country prefix for local phone numbers, e.g. "+44"; the national trunk prefix is dropped. Without it, national numbers stay national and still match their international form. */
  phonePrefix?: string;
  /** Add PageSpeed Insights mobile scores for the home page. */
  pageSpeed?: boolean;
  pageSpeedKey?: string;
  timeoutMs?: number;
  userAgent?: string;
  /** Injected fetch, for tests. */
  fetch?: typeof globalThis.fetch;
  /** Called with short progress messages. */
  onProgress?: (message: string) => void;
}
