import { domainToASCII } from "node:url";
import { questionBootstrap } from "./bootstrap.js";
import { ENGINES } from "./engines.js";
import type {
  AnswerAnalysis, AnswerRecord, ChannelSummary, CompetitorSummary, EngineAnswer, EngineId, EngineKind,
  MetricChange, PromptKind, PromptRow, QuestionBootstrap, Rate, Source, TopDomain, VisibilityComparison, VisibilityConfig,
  VisibilityMetrics, VisibilityReport,
} from "./types.js";

const PROMPT_KIND_ORDER: PromptKind[] = ["discovery", "control", "brand"];

const DEFAULT_LOCALE = "en";
const LATIN_RUN = /\p{Script=Latin}\p{M}*/gu;
const NON_WORD_RUN = /[^\p{L}\p{M}\p{N}\u200C\u200D]+/uy;
const SPACELESS_CHAR = /[\p{Script_Extensions=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}\p{Script_Extensions=Thai}\p{Script_Extensions=Lao}\p{Script_Extensions=Khmer}\p{Script_Extensions=Myanmar}]/u;
const ASCII_DOMAIN_RE = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)+$/;
const GOOGLE_REDIRECT = /(^|\.)vertexaisearch\.cloud\.google\.com$/;
const EXPLICIT_URL_RE = /https?:\/\/[^\s<>"'`()[\]{}]+/gi;
const BARE_HOST_RE = /[\p{L}\p{M}\p{N}\u00B7\u0375\u05F3\u05F4\u200C\u200D\u30FB-]+(?:[.。．｡][\p{L}\p{M}\p{N}\u00B7\u0375\u05F3\u05F4\u200C\u200D\u30FB-]+)+/gu;
const URL_TRAILING_PUNCT = /[.,;:!?。、）」』】]+$/;

/** Validate and normalize a bare hostname (Unicode or ASCII) to lowercase ASCII punycode, or null. Idempotent. */
export function parseBareHost(raw: string): string | null {
  const host = raw.trim();
  if (!host || /[\s/?#@:\\]/.test(host) || /[.。．｡]{2}$/.test(host)) return null;
  let ascii = domainToASCII(host).toLowerCase();
  if (!ascii) return null;
  if (ascii.endsWith(".")) ascii = ascii.slice(0, -1);
  if (!ascii || ascii.endsWith(".")) return null;
  while (ascii.startsWith("www.") && ascii.indexOf(".", 4) !== -1) ascii = ascii.slice(4);
  if (!ascii || ascii.length > 253 || !ASCII_DOMAIN_RE.test(ascii)) return null;
  return ascii;
}

/** Bare host, lowercased ASCII punycode, without scheme, path, trailing dot or "www.". */
export function normalizeDomain(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`"${value}" is not a domain like example.com.`);
  let candidate: string;
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new Error(`"${value}" is not a domain like example.com.`);
    }
    if (url.port || url.username || url.password) {
      throw new Error(`"${value}" is not a domain like example.com.`);
    }
    candidate = url.hostname;
  } else {
    if (/[\s?#@:\\]/.test(trimmed)) throw new Error(`"${value}" is not a domain like example.com.`);
    candidate = trimmed.replace(/\/.*$/, "");
  }
  const normalized = parseBareHost(candidate);
  if (!normalized) throw new Error(`"${value}" is not a domain like example.com.`);
  return normalized;
}

/** Deduplicated normalized domains for a brand or competitor (primary domain first). */
export function entityDomains(entity: { domain?: string; domains?: string[] }): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (value: string | undefined) => {
    if (!value) return;
    const host = parseBareHost(value) ?? value.trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
    if (host && !seen.has(host)) {
      seen.add(host);
      out.push(host);
    }
  };
  add(entity.domain);
  for (const extra of entity.domains ?? []) add(extra);
  return out;
}

/**
 * Case- and script-aware text folding that preserves non-Latin combining marks
 * (Devanagari matras, Arabic marks, Thai tone marks, Japanese dakuten).
 * Latin diacritics are folded only on Latin runs, Turkish dotless i folds to i,
 * and Greek final sigma folds to medial sigma.
 */
export function foldText(text: string): string {
  const nfkc = text.normalize("NFKC");
  const latinFolded = nfkc.replace(LATIN_RUN, (run) =>
    run.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/ı/g, "i"),
  );
  return latinFolded.toLowerCase().replace(/ς/g, "σ");
}

function foldWithRawMap(rawText: string): { folded: string; toRawIdx: number[] } {
  const parts: string[] = [];
  const toRawIdx: number[] = [];
  const graphemeSeg = new Intl.Segmenter(DEFAULT_LOCALE, { granularity: "grapheme" });
  for (const { segment, index } of graphemeSeg.segment(rawText)) {
    const folded = foldText(segment);
    for (let j = 0; j < folded.length; j++) {
      parts.push(folded[j]);
      toRawIdx.push(index);
    }
  }
  return { folded: parts.join(""), toRawIdx };
}

function cleanFolded(folded: string, foldedToRaw?: number[]): { text: string; toRawIdx: number[] } {
  const chars: string[] = [" "];
  const map: number[] = [0];
  let i = 0;
  let pendingSpace = false;
  let spaceOrigin = 0;
  while (i < folded.length) {
    NON_WORD_RUN.lastIndex = i;
    const m = NON_WORD_RUN.exec(folded);
    if (m) {
      if (chars.length > 1) {
        pendingSpace = true;
        spaceOrigin = foldedToRaw ? foldedToRaw[i] : i;
      }
      i += m[0].length;
      continue;
    }
    if (pendingSpace) {
      chars.push(" ");
      map.push(spaceOrigin);
      pendingSpace = false;
    }
    const cp = folded.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    const rawOrigin = foldedToRaw ? foldedToRaw[i] : i;
    chars.push(folded[i]);
    map.push(rawOrigin);
    if (step === 2) {
      chars.push(folded[i + 1]);
      map.push(rawOrigin);
    }
    i += step;
  }
  chars.push(" ");
  map.push(foldedToRaw ? (foldedToRaw.length ? foldedToRaw[foldedToRaw.length - 1] + 1 : 0) : folded.length);
  return { text: chars.join(""), toRawIdx: map };
}

/** Lowercase, Latin accents folded, non-Latin marks preserved, punctuation collapsed to one space. */
export function normalizeText(text: string): string {
  return cleanFolded(foldText(text)).text;
}

function safeLocale(language?: string): string {
  if (!language) return DEFAULT_LOCALE;
  try {
    return Intl.getCanonicalLocales(language)[0] ?? DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

interface HostOccurrence {
  host: string;
  index: number;
}

interface TextIndex {
  cleaned: string;
  toRawIdx: number[];
  wordStarts: Set<number>;
  wordEnds: Set<number>;
  graphemeBounds: Set<number>;
  graphemeSegmenter: Intl.Segmenter;
  hosts: HostOccurrence[];
}

/**
 * Extract canonical hostnames from text with exact DNS/IDNA semantics:
 * 1. Parse explicit URLs first and compare their canonical WHATWG hostnames.
 * 2. Outside URL spans, canonicalize bare host candidates whole through domainToASCII
 *    (no Latin accent folding, so distinct domains like backerei.example and
 *    bäckerei.example never collide).
 */
function extractHostOccurrences(rawText: string): HostOccurrence[] {
  const occurrences: HostOccurrence[] = [];
  const urlSpans: [number, number][] = [];

  for (const m of rawText.matchAll(EXPLICIT_URL_RE)) {
    const start = m.index!;
    const rawCandidate = m[0].replace(URL_TRAILING_PUNCT, "");
    const end = start + rawCandidate.length;
    try {
      const url = new URL(rawCandidate);
      const host = parseBareHost(url.hostname);
      if (host) {
        occurrences.push({ host, index: start });
        urlSpans.push([start, end]);
      }
    } catch {
      // Not a parseable URL; leave it for bare-host scanning.
    }
  }

  const insideUrl = (start: number, end: number) =>
    urlSpans.some(([uStart, uEnd]) => start < uEnd && end > uStart);

  for (const m of rawText.matchAll(BARE_HOST_RE)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (insideUrl(start, end)) continue;
    const host = parseBareHost(m[0]);
    if (host) occurrences.push({ host, index: start });
  }

  occurrences.sort((a, b) => a.index - b.index);
  return occurrences;
}

function buildTextIndex(rawText: string, language?: string): TextIndex {
  const locale = safeLocale(language);
  const { folded, toRawIdx: foldedToRaw } = foldWithRawMap(rawText);
  const { text: cleaned, toRawIdx } = cleanFolded(folded, foldedToRaw);
  const wordSegmenter = new Intl.Segmenter(locale, { granularity: "word" });
  const graphemeSegmenter = new Intl.Segmenter(locale, { granularity: "grapheme" });
  const wordStarts = new Set<number>();
  const wordEnds = new Set<number>();
  for (const seg of wordSegmenter.segment(cleaned)) {
    if (!seg.isWordLike) continue;
    wordStarts.add(seg.index);
    wordEnds.add(seg.index + seg.segment.length);
  }
  const graphemeBounds = new Set<number>([0, cleaned.length]);
  for (const seg of graphemeSegmenter.segment(cleaned)) {
    graphemeBounds.add(seg.index);
    graphemeBounds.add(seg.index + seg.segment.length);
  }
  return {
    cleaned,
    toRawIdx,
    wordStarts,
    wordEnds,
    graphemeBounds,
    graphemeSegmenter,
    hosts: extractHostOccurrences(rawText),
  };
}

function edgeGraphemes(text: string, segmenter: Intl.Segmenter): { first: string; last: string } {
  let first = "";
  let last = "";
  for (const seg of segmenter.segment(text)) {
    if (!first) first = seg.segment;
    last = seg.segment;
  }
  return { first, last };
}

/**
 * First offset in rawText where `name` occurs with script-appropriate boundaries:
 * word boundaries on space-delimited script edges, grapheme boundaries on spaceless script edges.
 * Arabic/Hebrew attached prefixes (e.g. "وال...") are kept distinct and handled via explicit aliases.
 */
function firstNameIndex(index: TextIndex, name: string): number {
  const needle = normalizeText(name).trim();
  if (!needle) return -1;
  const { first, last } = edgeGraphemes(needle, index.graphemeSegmenter);
  const leftSpaceless = SPACELESS_CHAR.test(first);
  const rightSpaceless = SPACELESS_CHAR.test(last);

  let from = 0;
  while (from <= index.cleaned.length - needle.length) {
    const pos = index.cleaned.indexOf(needle, from);
    if (pos < 0) return -1;
    const end = pos + needle.length;
    const leftOk = leftSpaceless ? index.graphemeBounds.has(pos) : index.wordStarts.has(pos);
    const rightOk = rightSpaceless ? index.graphemeBounds.has(end) : index.wordEnds.has(end);
    if (leftOk && rightOk) return index.toRawIdx[pos];
    from = pos + 1;
  }
  return -1;
}

function firstDomainIndex(index: TextIndex, domain: string): number {
  for (const occ of index.hosts) {
    if (hostBelongs(occ.host, domain)) return occ.index;
  }
  return -1;
}

function firstEntityIndex(
  index: TextIndex,
  entity: { name: string; aliases?: string[]; domain?: string; domains?: string[] },
): number {
  let best = -1;
  for (const name of [entity.name, ...(entity.aliases ?? [])]) {
    const at = firstNameIndex(index, name);
    if (at >= 0 && (best < 0 || at < best)) best = at;
  }
  for (const domain of entityDomains(entity)) {
    const at = firstDomainIndex(index, domain);
    if (at >= 0 && (best < 0 || at < best)) best = at;
  }
  return best;
}

/** Shared brand matcher used by both answer analysis and discovery anti-leak validation. */
export function matchesBrand(
  text: string,
  config: Pick<VisibilityConfig, "brand" | "aliases" | "domain" | "domains" | "language">,
): boolean {
  const index = buildTextIndex(text, config.language);
  return firstEntityIndex(index, {
    name: config.brand,
    aliases: config.aliases,
    domain: config.domain,
    domains: config.domains,
  }) >= 0;
}

/** The site a source belongs to (ASCII punycode). Gemini cites through redirect URLs whose title is the domain. */
export function sourceHost(source: Source): string | null {
  let host: string;
  try {
    host = new URL(source.url).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
  if (GOOGLE_REDIRECT.test(host) && source.title) {
    const redirected = parseBareHost(source.title);
    if (redirected) return redirected;
  }
  return parseBareHost(host) ?? (host.replace(/^www\./, "") || null);
}

export function hostBelongs(host: string | null, domain: string | undefined): boolean {
  if (!host || !domain) return false;
  const h = parseBareHost(host) ?? host.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  const d = parseBareHost(domain) ?? domain.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  return h === d || h.endsWith(`.${d}`);
}

function hostBelongsAny(host: string | null, domains: string[]): boolean {
  return domains.some((d) => hostBelongs(host, d));
}

export interface AnalyzeOptions {
  /** The question asked. A link that only repeats a URL or domain written in it is an echo, not a citation. */
  prompt?: string;
  /**
   * False when citations are links parsed from the answer text (CLI agents): only pages the
   * engine actually fetched or searched then count as "in sources". Defaults to true.
   */
  citationsConsulted?: boolean;
}

/** Host plus path without trailing slash, the identity used to spot a link that repeats the question. */
function linkKey(host: string, path: string): string {
  return `${host}${path.replace(/\/+$/, "")}`;
}

/** URLs and bare domains written in the question, as link keys (a bare domain means its home page). */
function promptLinkKeys(prompt: string): Set<string> {
  const keys = new Set<string>();
  for (const m of prompt.matchAll(EXPLICIT_URL_RE)) {
    try {
      const url = new URL(m[0].replace(URL_TRAILING_PUNCT, ""));
      const host = parseBareHost(url.hostname);
      if (host) keys.add(linkKey(host, url.pathname));
    } catch {
      // Not a parseable URL: the bare-host pass below still sees its host.
    }
  }
  for (const { host } of extractHostOccurrences(prompt)) keys.add(linkKey(host, ""));
  return keys;
}

function sourceLinkKey(source: Source): string | null {
  const host = sourceHost(source);
  if (!host) return null;
  let path = "";
  try {
    path = new URL(source.url).pathname;
  } catch {
    return null;
  }
  return linkKey(host, path);
}

/** Pure: did this answer name you, cite you, and where did you rank among the brands it named? */
export function analyzeAnswer(
  answer: Pick<EngineAnswer, "text" | "citations" | "sources">, config: VisibilityConfig, options: AnalyzeOptions = {},
): AnswerAnalysis {
  const index = buildTextIndex(answer.text, config.language);
  const brandDoms = entityDomains(config);
  const brandAt = firstEntityIndex(index, {
    name: config.brand,
    aliases: config.aliases,
    domain: config.domain,
    domains: config.domains,
  });
  const competitors = (config.competitors ?? []).map((c) => ({
    name: c.name,
    domains: entityDomains(c),
    at: firstEntityIndex(index, c),
  }));
  const echoed = options.prompt ? promptLinkKeys(options.prompt) : new Set<string>();
  const citations = echoed.size
    ? answer.citations.filter((c) => {
      const key = sourceLinkKey(c);
      return !key || !echoed.has(key);
    })
    : answer.citations;
  const citedHosts = citations.map(sourceHost);
  const consulted = options.citationsConsulted === false ? answer.sources : [...answer.sources, ...citations];
  const sourceHosts = consulted.map(sourceHost);
  const mentionedCompetitors = competitors.filter((c) => c.at >= 0).sort((a, b) => a.at - b.at);
  const order = [...mentionedCompetitors.map((c) => c.at), ...(brandAt >= 0 ? [brandAt] : [])].sort((a, b) => a - b);
  return {
    mentioned: brandAt >= 0,
    cited: citedHosts.some((h) => hostBelongsAny(h, brandDoms)),
    sourced: sourceHosts.some((h) => hostBelongsAny(h, brandDoms)),
    position: brandAt >= 0 ? order.indexOf(brandAt) + 1 : null,
    competitorsMentioned: mentionedCompetitors.map((c) => c.name),
    competitorsCited: competitors.filter((c) => citedHosts.some((h) => hostBelongsAny(h, c.domains))).map((c) => c.name),
    citedDomains: [...new Set(citedHosts.filter((h): h is string => Boolean(h)))],
  };
}

/** 95% Wilson score interval. */
export function wilson(hits: number, n: number): Rate | null {
  if (!n) return null;
  const z = 1.96;
  const p = hits / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  const round = (x: number) => Math.round(x * 1000) / 1000;
  return { value: round(p), low: round(Math.max(0, centre - half)), high: round(Math.min(1, centre + half)), hits, n };
}

export function metricsFor(records: AnswerRecord[], bootstrap?: QuestionBootstrap): VisibilityMetrics {
  const ok = records.filter((r) => r.ok && r.analysis);
  const failed = records.filter((r) => !r.ok && r.state !== "rate_limited" && r.state !== "pending").length;
  const count = (f: (a: AnswerAnalysis) => boolean) => ok.filter((r) => f(r.analysis!)).length;
  const positions = ok.map((r) => r.analysis!.position).filter((p): p is number => p !== null);
  const brand = count((a) => a.mentioned);
  const others = ok.reduce((n, r) => n + r.analysis!.competitorsMentioned.length, 0);
  return {
    answers: ok.length,
    failed,
    mentionRate: wilson(brand, ok.length),
    citationRate: wilson(count((a) => a.cited), ok.length),
    sourceRate: wilson(count((a) => a.sourced), ok.length),
    ...(bootstrap && { questionBootstrap: bootstrap }),
    avgPosition: positions.length ? Math.round((positions.reduce((a, b) => a + b, 0) / positions.length) * 100) / 100 : null,
    shareOfVoice: brand + others ? Math.round((brand / (brand + others)) * 1000) / 1000 : null,
  };
}

/** Build the summary part of a report from its answers. */
export function summarize(results: AnswerRecord[], config: VisibilityConfig, engines: EngineId[]): VisibilityReport["summary"] {
  const byEngine: VisibilityReport["summary"]["byEngine"] = {};
  for (const e of engines) {
    const records = results.filter((r) => r.engine === e);
    byEngine[e] = metricsFor(records, questionBootstrap(records));
  }

  const panelByText = new Map((config.panel ?? []).map((p) => [p.text, p]));
  const byPrompt: PromptRow[] = config.prompts.map((prompt) => {
    const meta = panelByText.get(prompt);
    const row: PromptRow = {
      prompt,
      ...(meta ? { promptId: meta.id, promptKind: meta.kind } : {}),
      byEngine: {},
    };
    for (const e of engines) {
      const rs = results.filter((r) => r.prompt === prompt && r.engine === e);
      const ok = rs.filter((r) => r.ok && r.analysis);
      row.byEngine[e] = {
        answers: ok.length,
        mentioned: ok.filter((r) => r.analysis!.mentioned).length,
        cited: ok.filter((r) => r.analysis!.cited).length,
        failed: rs.filter((r) => !r.ok && r.state !== "rate_limited" && r.state !== "pending").length,
      };
    }
    return row;
  });

  const channels = enginesByChannel(engines);
  const byChannel: NonNullable<VisibilityReport["summary"]["byChannel"]> = {};
  for (const [channel, ids] of channels) {
    const records = results.filter((r) => ids.includes(r.engine));
    const bootstrap = ids.length === 1 ? byEngine[ids[0]]!.questionBootstrap : questionBootstrap(records);
    byChannel[channel] = {
      channel, engines: ids, metrics: metricsFor(records, bootstrap),
      ...summarizeCompetitorsAndDomains(records, config),
    };
  }
  const overall = metricsFor(results);
  if (channels.size === 1 && results.every((r) => engines.includes(r.engine))) {
    overall.questionBootstrap = byChannel[channels.keys().next().value!]!.metrics.questionBootstrap;
  }

  // Per kind of question, never pooled across channels: brand questions name you, so they measure recall.
  const kinds = PROMPT_KIND_ORDER.filter((k) => (config.panel ?? []).some((p) => p.kind === k));
  let byKind: VisibilityReport["summary"]["byKind"];
  if (kinds.length > 1) {
    byKind = {};
    for (const [channel, ids] of channels) {
      const perKind: Partial<Record<PromptKind, VisibilityMetrics>> = {};
      for (const kind of kinds) {
        const records = results.filter((r) => ids.includes(r.engine) && r.promptKind === kind);
        perKind[kind] = metricsFor(records, questionBootstrap(records));
      }
      byKind[channel] = perKind;
    }
  }
  return {
    overall,
    byEngine,
    byPrompt,
    ...summarizeCompetitorsAndDomains(results, config),
    byChannel,
    ...(byKind ? { byKind } : {}),
    ...(channels.size > 1 ? { mixedChannels: true } : {}),
  };
}

function summarizeCompetitorsAndDomains(
  results: AnswerRecord[], config: VisibilityConfig,
): { competitors: CompetitorSummary[]; topDomains: TopDomain[] } {
  const ok = results.filter((r) => r.ok && r.analysis);
  const totalMentions = ok.reduce((n, r) => n + (r.analysis!.mentioned ? 1 : 0) + r.analysis!.competitorsMentioned.length, 0);
  const share = (n: number) => (ok.length ? Math.round((n / ok.length) * 1000) / 1000 : null);
  const competitors = (config.competitors ?? []).map((c) => {
    const mentions = ok.filter((r) => r.analysis!.competitorsMentioned.includes(c.name)).length;
    const compDomains = entityDomains(c);
    return {
      name: c.name,
      mentionRate: share(mentions),
      citationRate: compDomains.length ? share(ok.filter((r) => r.analysis!.competitorsCited.includes(c.name)).length) : null,
      shareOfVoice: totalMentions ? Math.round((mentions / totalMentions) * 1000) / 1000 : null,
    };
  });

  const brandDoms = entityDomains(config);
  const domainCounts = new Map<string, number>();
  for (const r of ok) for (const d of r.analysis!.citedDomains) domainCounts.set(d, (domainCounts.get(d) ?? 0) + 1);
  const topDomains = [...domainCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 15).map(([domain, answers]) => {
    if (hostBelongsAny(domain, brandDoms)) return { domain, answers, owner: "you" as const };
    const competitor = (config.competitors ?? []).find((c) => hostBelongsAny(domain, entityDomains(c)));
    return competitor ? { domain, answers, owner: "competitor" as const, name: competitor.name } : { domain, answers, owner: "other" as const };
  });

  return { competitors, topDomains };
}

/** Two-proportion z-test at 95%. Under 10 answers on either side nothing counts as a real change. */
function zSignificant(a: Rate, b: Rate): boolean {
  if (a.n < 10 || b.n < 10) return false;
  const pooled = (a.hits + b.hits) / (a.n + b.n);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / a.n + 1 / b.n));
  if (!se) return false;
  return Math.abs((b.hits / b.n - a.hits / a.n) / se) >= 1.96;
}

function enginesByChannel(engines: EngineId[]): Map<EngineKind, EngineId[]> {
  const channels = new Map<EngineKind, EngineId[]>();
  for (const id of engines) {
    const channel = ENGINES[id]?.kind ?? "api";
    const ids = channels.get(channel);
    if (ids) ids.push(id);
    else channels.set(channel, [id]);
  }
  return channels;
}

/** Read channel metrics from current reports or derive them from a legacy baseline. */
export function channelSummaries(report: VisibilityReport): Partial<Record<EngineKind, ChannelSummary>> {
  if (report.summary.byChannel) return report.summary.byChannel;

  const channels = enginesByChannel(report.engines.map((e) => e.id));
  const results = report.results;
  const summaries: Partial<Record<EngineKind, ChannelSummary>> = {};
  for (const [channel, engines] of channels) {
    let metrics: VisibilityMetrics | undefined;
    if (results?.length) {
      const records = results.filter((r) => engines.includes(r.engine));
      metrics = metricsFor(records, questionBootstrap(records));
    } else if (channels.size === 1) {
      metrics = report.summary.overall;
    } else if (engines.length === 1) {
      metrics = report.summary.byEngine?.[engines[0]];
    }
    if (metrics) summaries[channel] = { channel, engines, metrics };
  }
  return summaries;
}

function measuredPairCounts(report: VisibilityReport, engines: EngineId[]): Map<string, number> {
  const allowed = new Set(engines);
  const counts = new Map<string, number>();
  if (report.results?.length) {
    for (const r of report.results) {
      if (r.ok && r.analysis && allowed.has(r.engine)) {
        const key = `${r.engine}\0${r.prompt}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return counts;
  }
  for (const row of report.summary.byPrompt ?? []) {
    for (const id of engines) {
      const answers = row.byEngine[id]?.answers ?? 0;
      if (answers > 0) counts.set(`${id}\0${row.prompt}`, answers);
    }
  }
  return counts;
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) if (!b.has(item)) return false;
  return true;
}

function intersect(a: Set<string>, b: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const item of a) if (b.has(item)) out.add(item);
  return out;
}

/** Exact integer cross-multiplication check that relative pair weights match across two maps. */
function sameRelativeWeights(before: Map<string, number>, after: Map<string, number>, keys: Set<string>): boolean {
  let totalBefore = 0;
  let totalAfter = 0;
  for (const k of keys) {
    totalBefore += before.get(k) ?? 0;
    totalAfter += after.get(k) ?? 0;
  }
  if (!totalBefore || !totalAfter) return false;
  for (const k of keys) {
    if ((before.get(k) ?? 0) * totalAfter !== (after.get(k) ?? 0) * totalBefore) return false;
  }
  return true;
}

function scopedMetrics(
  report: VisibilityReport,
  allowedPairs: Set<string>,
  fullCoverage: boolean,
  fullMetrics: VisibilityMetrics | undefined,
): VisibilityMetrics | undefined {
  if (fullCoverage) return fullMetrics;
  if (!report.results?.length) return undefined;
  return metricsFor(report.results.filter((r) => allowedPairs.has(`${r.engine}\0${r.prompt}`)));
}

function promptMajority(
  beforeRow: PromptRow | undefined, afterRow: PromptRow | undefined, engines: EngineId[],
): { was: boolean | null; now: boolean | null; weightMismatch?: boolean } {
  if (!beforeRow || !afterRow) return { was: null, now: null };
  const bMap = new Map<string, number>();
  const aMap = new Map<string, number>();
  let bAnswers = 0, bMentioned = 0, aAnswers = 0, aMentioned = 0;
  for (const id of engines) {
    const bCell = beforeRow.byEngine[id];
    const aCell = afterRow.byEngine[id];
    if (!bCell?.answers || !aCell?.answers) return { was: null, now: null };
    bMap.set(id, bCell.answers);
    aMap.set(id, aCell.answers);
    bAnswers += bCell.answers;
    bMentioned += bCell.mentioned;
    aAnswers += aCell.answers;
    aMentioned += aCell.mentioned;
  }
  if (!sameRelativeWeights(bMap, aMap, new Set(engines))) {
    return { was: null, now: null, weightMismatch: true };
  }
  return {
    was: bAnswers ? bMentioned / bAnswers >= 0.5 : null,
    now: aAnswers ? aMentioned / aAnswers >= 0.5 : null,
  };
}

function comparePromptMajorities(
  before: VisibilityReport, after: VisibilityReport, engines: EngineId[], warnings: string[], channel?: EngineKind,
): { gained: string[]; lost: string[] } {
  const gained: string[] = [];
  const lost: string[] = [];
  const beforeRows = new Map(before.summary.byPrompt?.map((row) => [row.prompt, row]));
  const afterRows = new Map(after.summary.byPrompt?.map((row) => [row.prompt, row]));
  let skippedWeightedPrompts = 0;
  for (const prompt of after.prompts) {
    const { was, now, weightMismatch } = promptMajority(beforeRows.get(prompt), afterRows.get(prompt), engines);
    if (weightMismatch) {
      skippedWeightedPrompts++;
      continue;
    }
    if (was === false && now === true) gained.push(prompt);
    if (was === true && now === false) lost.push(prompt);
  }
  if (skippedWeightedPrompts > 0) {
    const prefix = channel ? `${channel.toUpperCase()} channel ` : "";
    warnings.push(`Skipped ${prefix}gained/lost classification for ${skippedWeightedPrompts} question(s) whose per-engine sample weights differ between baseline and current run.`);
  }
  return { gained, lost };
}

/**
 * Compare two visibility reports of the same brand.
 * Each scope uses shared measured (engine, prompt) pairs with matching relative weights.
 * API and CLI channels are never pooled, and small samples are flagged as noise.
 */
export function compareVisibility(before: VisibilityReport, after: VisibilityReport): VisibilityComparison {
  if (before.kind !== "visibility" || !before.summary) throw new Error("The baseline is not a geocheck visibility report (--format json).");
  if (before.domain !== after.domain) throw new Error(`The baseline is for ${before.domain}, this run is for ${after.domain}: different domains cannot be compared.`);

  const warnings: string[] = [];
  const changes: MetricChange[] = [];
  const beforeEngineIds = before.engines.map((e) => e.id);
  const afterEngineIds = after.engines.map((e) => e.id);
  const sharedEngines = afterEngineIds.filter((id) => beforeEngineIds.includes(id) && before.summary.byEngine[id]);
  const beforeChannels = enginesByChannel(beforeEngineIds);
  const afterChannels = enginesByChannel(afterEngineIds);
  const sameChannel = beforeChannels.size === 1 && afterChannels.size === 1 && afterChannels.has(beforeChannels.keys().next().value!);
  const sameEngineSet = sameSet(new Set(beforeEngineIds), new Set(afterEngineIds));

  const compareScope = (
    scope: MetricChange["scope"], engines: EngineId[], beforeMetrics?: VisibilityMetrics, afterMetrics?: VisibilityMetrics,
  ) => {
    const isChannel = scope === "api" || scope === "cli";
    const aggregate = scope === "overall" || isChannel;
    const label = scope === "overall" ? "Overall" : isChannel ? `${scope.toUpperCase()} channel` : scope;
    const unit = aggregate ? "engine/question" : "question";
    const beforeCounts = measuredPairCounts(before, engines);
    const afterCounts = measuredPairCounts(after, engines);
    const beforePairs = new Set(beforeCounts.keys());
    const afterPairs = new Set(afterCounts.keys());
    const sharedPairs = intersect(beforePairs, afterPairs);
    const fullCoverage = sameSet(beforePairs, afterPairs);
    if (!sharedPairs.size && aggregate && (beforePairs.size || afterPairs.size)) {
      warnings.push(`${label} comparison suppressed because baseline and current runs share no measured ${unit} pairs.`);
      return;
    }
    if (!fullCoverage && (aggregate || sharedPairs.size > 0)) {
      const coverage = aggregate ? "engine/question pair(s) because baseline and current coverage differ" : "question(s)";
      warnings.push(`${label} comparison restricted to ${sharedPairs.size} shared measured ${coverage}.`);
    }
    if (!sharedPairs.size) return;
    if (!sameRelativeWeights(beforeCounts, afterCounts, sharedPairs)) {
      warnings.push(`${label} comparison suppressed because sample weights per ${unit} differ between baseline and current run.`);
      return;
    }
    // Each side needs raw results only when its own coverage goes beyond the shared pairs.
    const a = scopedMetrics(before, sharedPairs, sameSet(beforePairs, sharedPairs), beforeMetrics);
    const b = scopedMetrics(after, sharedPairs, sameSet(afterPairs, sharedPairs), afterMetrics);
    if (!a || !b) {
      if (aggregate) {
        const reason = fullCoverage ? "summary metrics were unavailable" : "raw results were unavailable to align partial coverage";
        warnings.push(`${label} comparison suppressed because ${reason}.`);
      }
      return;
    }
    for (const metric of ["mentionRate", "citationRate", "sourceRate"] as const) {
      const x = a[metric], y = b[metric];
      if (!x || !y) continue;
      changes.push({ metric, scope, before: x.value, after: y.value, delta: Math.round((y.value - x.value) * 1000) / 10, significant: zSignificant(x, y) });
    }
  };

  let gained: string[] = [];
  let lost: string[] = [];
  const byChannel: NonNullable<VisibilityComparison["byChannel"]> = {};
  if (!sameChannel) {
    if (!sameSet(new Set(beforeChannels.keys()), new Set(afterChannels.keys()))) {
      warnings.push("Overall comparison and overall gained/lost prompts were suppressed because baseline and current runs use different channels (API engines, CLI agents).");
    }
    const beforeSummaries = channelSummaries(before);
    const afterSummaries = channelSummaries(after);
    for (const channel of ["api", "cli"] as const) {
      const beforeIds = beforeChannels.get(channel);
      const afterIds = afterChannels.get(channel);
      const label = `${channel.toUpperCase()} channel`;
      if (!beforeIds || !afterIds) {
        if (beforeIds || afterIds) warnings.push(`${label} is present only in the ${beforeIds ? "baseline" : "current"} run.`);
      } else if (!sameSet(new Set(beforeIds), new Set(afterIds))) {
        warnings.push(`${label} comparison and gained/lost prompts were suppressed because baseline and current runs use different engine sets.`);
      } else {
        compareScope(channel, afterIds, beforeSummaries[channel]?.metrics, afterSummaries[channel]?.metrics);
        byChannel[channel] = comparePromptMajorities(before, after, afterIds, warnings, channel);
      }
    }
  } else if (!sameEngineSet) {
    warnings.push("Overall comparison and gained/lost prompts were suppressed because baseline and current runs use different engine sets.");
  } else if (sharedEngines.length) {
    compareScope("overall", sharedEngines, before.summary.overall, after.summary.overall);
  }

  for (const id of sharedEngines) {
    compareScope(id, [id], before.summary.byEngine[id], after.summary.byEngine[id]);
  }
  if (sameChannel && sameEngineSet && sharedEngines.length) {
    ({ gained, lost } = comparePromptMajorities(before, after, sharedEngines, warnings));
  }

  return {
    baselineDate: before.createdAt,
    changes,
    gained,
    lost,
    ...(Object.keys(byChannel).length ? { byChannel } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}
