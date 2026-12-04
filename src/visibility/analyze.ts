import type {
  AnswerAnalysis, AnswerRecord, EngineAnswer, EngineId, MetricChange, PromptRow, Rate, Source,
  VisibilityComparison, VisibilityConfig, VisibilityMetrics, VisibilityReport,
} from "./types.js";

/** Lowercase, no accents, every run of punctuation or space collapsed to one space. */
export function normalizeText(text: string): string {
  return ` ${text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
}

/** Index of the first whole-word occurrence of any of the names, or -1. */
function firstIndex(normalized: string, names: string[]): number {
  let best = -1;
  for (const name of names) {
    const needle = normalizeText(name);
    if (needle.trim() === "") continue;
    const i = normalized.indexOf(needle);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

const GOOGLE_REDIRECT = /(^|\.)vertexaisearch\.cloud\.google\.com$/;

/** The site a source belongs to. Gemini cites through redirect URLs whose title is the domain. */
export function sourceHost(source: Source): string | null {
  let host: string;
  try {
    host = new URL(source.url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (GOOGLE_REDIRECT.test(host) && source.title && /^[a-z\d-]+(\.[a-z\d-]+)+$/i.test(source.title.trim())) host = source.title.trim().toLowerCase();
  return host.replace(/^www\./, "");
}

export function hostBelongs(host: string | null, domain: string | undefined): boolean {
  if (!host || !domain) return false;
  return host === domain || host.endsWith(`.${domain}`);
}

function namesFor(entity: { name: string; aliases?: string[]; domain?: string }): string[] {
  return [entity.name, ...(entity.aliases ?? []), ...(entity.domain ? [entity.domain] : [])];
}

/** Pure: did this answer name you, cite you, and where did you rank among the brands it named? */
export function analyzeAnswer(answer: Pick<EngineAnswer, "text" | "citations" | "sources">, config: VisibilityConfig): AnswerAnalysis {
  const text = normalizeText(answer.text);
  const brandAt = firstIndex(text, namesFor({ name: config.brand, aliases: config.aliases, domain: config.domain }));
  const competitors = (config.competitors ?? []).map((c) => ({ name: c.name, domain: c.domain, at: firstIndex(text, namesFor(c)) }));
  const citedHosts = answer.citations.map(sourceHost);
  const sourceHosts = [...answer.sources, ...answer.citations].map(sourceHost);
  const mentionedCompetitors = competitors.filter((c) => c.at >= 0).sort((a, b) => a.at - b.at);
  const order = [...mentionedCompetitors.map((c) => c.at), ...(brandAt >= 0 ? [brandAt] : [])].sort((a, b) => a - b);
  return {
    mentioned: brandAt >= 0,
    cited: citedHosts.some((h) => hostBelongs(h, config.domain)),
    sourced: sourceHosts.some((h) => hostBelongs(h, config.domain)),
    position: brandAt >= 0 ? order.indexOf(brandAt) + 1 : null,
    competitorsMentioned: mentionedCompetitors.map((c) => c.name),
    competitorsCited: competitors.filter((c) => citedHosts.some((h) => hostBelongs(h, c.domain))).map((c) => c.name),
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

export function metricsFor(records: AnswerRecord[]): VisibilityMetrics {
  const ok = records.filter((r) => r.ok && r.analysis);
  const count = (f: (a: AnswerAnalysis) => boolean) => ok.filter((r) => f(r.analysis!)).length;
  const positions = ok.map((r) => r.analysis!.position).filter((p): p is number => p !== null);
  const brand = count((a) => a.mentioned);
  const others = ok.reduce((n, r) => n + r.analysis!.competitorsMentioned.length, 0);
  return {
    answers: ok.length,
    failed: records.length - ok.length,
    mentionRate: wilson(brand, ok.length),
    citationRate: wilson(count((a) => a.cited), ok.length),
    sourceRate: wilson(count((a) => a.sourced), ok.length),
    avgPosition: positions.length ? Math.round((positions.reduce((a, b) => a + b, 0) / positions.length) * 100) / 100 : null,
    shareOfVoice: brand + others ? Math.round((brand / (brand + others)) * 1000) / 1000 : null,
  };
}

/** Build the summary part of a report from its answers. */
export function summarize(results: AnswerRecord[], config: VisibilityConfig, engines: EngineId[]): VisibilityReport["summary"] {
  const byEngine: VisibilityReport["summary"]["byEngine"] = {};
  for (const e of engines) byEngine[e] = metricsFor(results.filter((r) => r.engine === e));

  const byPrompt: PromptRow[] = config.prompts.map((prompt) => {
    const row: PromptRow = { prompt, byEngine: {} };
    for (const e of engines) {
      const rs = results.filter((r) => r.prompt === prompt && r.engine === e);
      const ok = rs.filter((r) => r.ok && r.analysis);
      row.byEngine[e] = {
        answers: ok.length,
        mentioned: ok.filter((r) => r.analysis!.mentioned).length,
        cited: ok.filter((r) => r.analysis!.cited).length,
        failed: rs.length - ok.length,
      };
    }
    return row;
  });

  const ok = results.filter((r) => r.ok && r.analysis);
  const totalMentions = ok.reduce((n, r) => n + (r.analysis!.mentioned ? 1 : 0) + r.analysis!.competitorsMentioned.length, 0);
  const share = (n: number) => (ok.length ? Math.round((n / ok.length) * 1000) / 1000 : null);
  const competitors = (config.competitors ?? []).map((c) => {
    const mentions = ok.filter((r) => r.analysis!.competitorsMentioned.includes(c.name)).length;
    return {
      name: c.name,
      mentionRate: share(mentions),
      citationRate: c.domain ? share(ok.filter((r) => r.analysis!.competitorsCited.includes(c.name)).length) : null,
      shareOfVoice: totalMentions ? Math.round((mentions / totalMentions) * 1000) / 1000 : null,
    };
  });

  const domainCounts = new Map<string, number>();
  for (const r of ok) for (const d of r.analysis!.citedDomains) domainCounts.set(d, (domainCounts.get(d) ?? 0) + 1);
  const topDomains = [...domainCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 15).map(([domain, answers]) => {
    if (hostBelongs(domain, config.domain)) return { domain, answers, owner: "you" as const };
    const competitor = (config.competitors ?? []).find((c) => hostBelongs(domain, c.domain));
    return competitor ? { domain, answers, owner: "competitor" as const, name: competitor.name } : { domain, answers, owner: "other" as const };
  });

  return { overall: metricsFor(results), byEngine, byPrompt, competitors, topDomains };
}

/** Two-proportion z-test at 95%. Under 10 answers on either side nothing counts as a real change. */
function zSignificant(a: Rate, b: Rate): boolean {
  if (a.n < 10 || b.n < 10) return false;
  const pooled = (a.hits + b.hits) / (a.n + b.n);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / a.n + 1 / b.n));
  if (!se) return false;
  return Math.abs((b.hits / b.n - a.hits / a.n) / se) >= 1.96;
}

/** Compare two visibility reports of the same brand. Small samples are flagged as noise, never as wins. */
export function compareVisibility(before: VisibilityReport, after: VisibilityReport): VisibilityComparison {
  if (before.kind !== "visibility" || !before.summary) throw new Error("The baseline is not a geocheck visibility report (--format json).");
  if (before.domain !== after.domain) throw new Error(`The baseline is for ${before.domain}, this run is for ${after.domain}: different domains cannot be compared.`);
  const changes: MetricChange[] = [];
  const scopes: ("overall" | EngineId)[] = ["overall", ...after.engines.map((e) => e.id).filter((id) => before.summary.byEngine[id])];
  for (const scope of scopes) {
    const a = scope === "overall" ? before.summary.overall : before.summary.byEngine[scope];
    const b = scope === "overall" ? after.summary.overall : after.summary.byEngine[scope];
    if (!a || !b) continue;
    for (const metric of ["mentionRate", "citationRate", "sourceRate"] as const) {
      const x = a[metric], y = b[metric];
      if (!x || !y) continue;
      changes.push({ metric, scope, before: x.value, after: y.value, delta: Math.round((y.value - x.value) * 1000) / 10, significant: zSignificant(x, y) });
    }
  }
  const majority = (report: VisibilityReport, prompt: string): boolean | null => {
    const row = report.summary.byPrompt.find((p) => p.prompt === prompt);
    if (!row) return null;
    let answers = 0, mentioned = 0;
    for (const v of Object.values(row.byEngine)) { answers += v?.answers ?? 0; mentioned += v?.mentioned ?? 0; }
    return answers ? mentioned / answers >= 0.5 : null;
  };
  const gained: string[] = [], lost: string[] = [];
  for (const prompt of after.prompts) {
    const was = majority(before, prompt), now = majority(after, prompt);
    if (was === false && now === true) gained.push(prompt);
    if (was === true && now === false) lost.push(prompt);
  }
  return { baselineDate: before.createdAt, changes, gained, lost };
}
