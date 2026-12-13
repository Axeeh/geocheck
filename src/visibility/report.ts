import { channelSummaries } from "./analyze.js";
import { ENGINES } from "./engines.js";
import type {
  ChannelSummary,
  CompetitorSummary,
  EngineId,
  EngineKind,
  MetricChange,
  Rate,
  RateInterval,
  TopDomain,
  VisibilityMetrics,
  VisibilityReport,
} from "./types.js";

export const SHORT: Record<EngineId, string> = { openai: "ChatGPT", perplexity: "Perplexity", gemini: "Gemini", anthropic: "Claude", codex: "Codex CLI", "claude-code": "Claude Code" };
const CHANNEL_ORDER: readonly EngineKind[] = ["api", "cli"];
export const CHANNEL_LABEL: Record<EngineKind, string> = { api: "API engines", cli: "CLI agents" };
const CHANNEL_ALL_LABEL: Record<EngineKind, string> = { api: "All API engines", cli: "All CLI agents" };
const METRIC_LABEL = { mentionRate: "mentioned", citationRate: "cited", sourceRate: "in sources" } as const;

const pct = (x: number | null | undefined) => (x === null || x === undefined ? "n/a" : `${Math.round(x * 100)}%`);
export const rate = (r: Rate | null) => (r ? `${pct(r.value)} (${pct(r.low)}-${pct(r.high)})` : "n/a");

function domainsLabel(r: VisibilityReport): string {
  return [r.domain, ...(r.domains ?? [])].join(", ");
}

function isPartial(r: VisibilityReport): boolean {
  const c = r.counts;
  return Boolean(
    c && (c.stoppedByCap || c.rateLimited > 0 || c.pending > 0 || c.skippedByCap > 0 || c.deferredByRateLimit > 0 || c.attempted < c.planned),
  );
}

function isMixedChannels(r: VisibilityReport, byChannel: Partial<Record<EngineKind, ChannelSummary>>): boolean {
  if (r.summary.mixedChannels) return true;
  if (byChannel.api && byChannel.cli) return true;
  const kinds = new Set(r.engines.map((e) => ENGINES[e.id]?.kind));
  return kinds.has("api") && kinds.has("cli");
}

function scopeLabel(scope: MetricChange["scope"]): string {
  if (scope === "overall") return "All engines";
  if (scope === "api" || scope === "cli") return CHANNEL_LABEL[scope];
  return SHORT[scope];
}

function notes(r: VisibilityReport, byChannel: Partial<Record<EngineKind, ChannelSummary>>, mixed: boolean): string[] {
  const out: string[] = [];
  if (mixed) {
    for (const ch of CHANNEL_ORDER) {
      const chEngines = r.engines.map((e) => e.id).filter((id) => ENGINES[id]?.kind === ch);
      if (!chEngines.length) continue;
      // Pre-0.3.0 reports may lack channel metrics: fall back to the per-engine answer counts.
      const n = byChannel[ch]?.metrics.answers ?? chEngines.reduce((sum, id) => sum + (r.summary.byEngine[id]?.answers ?? 0), 0);
      if (n === 0) out.push(`No measured answers for ${CHANNEL_LABEL[ch]}: their rates are not measured.`);
      else if (n < 30) out.push(`Only ${n} answers for ${CHANNEL_LABEL[ch]}: the ranges in brackets are wide. Use more questions or --runs 3 for a baseline you can compare against.`);
    }
  } else {
    const n = r.summary.overall.answers;
    if (n < 30) out.push(`Only ${n} answers: the ranges in brackets are wide. Use more questions or --runs 3 for a baseline you can compare against.`);
  }
  if (r.counts) {
    const unit = r.counts.hasStore ? "slot(s)" : "calls";
    if (r.counts.failed) out.push(`${r.counts.failed} ${unit} failed and are left out of every rate (not measured, not "not mentioned").`);
    if (r.counts.rateLimited) {
      out.push(
        r.counts.hasStore
          ? `${r.counts.rateLimited} slot(s) hit a rate or subscription limit and are left out of every rate; resume the same --dir later to collect them.`
          : `${r.counts.rateLimited} calls hit a rate or subscription limit and are left out of every rate; pass --dir to save progress and resume later.`,
      );
    }
    if (r.counts.deferredByRateLimit) {
      out.push(`${r.counts.deferredByRateLimit} planned slot(s) were deferred after an engine hit a rate or subscription limit.`);
    }
    if (r.counts.pending) out.push(`${r.counts.pending} slot(s) are still pending from an interrupted run (not auto-retried; pass --retry-errors to re-run them).`);
    if (r.counts.stoppedByCap) out.push(`Stopped by --max-calls after ${r.counts.httpCalls} provider call(s); ${r.counts.skippedByCap} planned slot(s) were not attempted.`);
  } else if (r.summary.overall.failed) {
    out.push(`${r.summary.overall.failed} calls failed and are left out of every rate (not measured, not "not mentioned").`);
  }
  for (const e of r.engines) {
    if (e.note) out.push(`${SHORT[e.id]}: ${e.note}`);
    if (e.actualModels && e.actualModels.length > 1) {
      out.push(`${SHORT[e.id]}: provider reported multiple models during this run (${e.actualModels.join(", ")}).`);
    }
  }
  if (r.panel?.some((p) => p.kind === "control" || p.kind === "brand")) {
    out.push(`Panel includes typed control or brand prompts alongside discovery prompts: ${mixed ? "channel" : "overall"} rates pool them, so read "By kind of question" and the per-question rows.`);
  }
  const kinds = new Set(r.engines.map((e) => ENGINES[e.id]?.kind));
  if (kinds.has("api")) out.push("API answers come from the providers' APIs with web search on. They are close to, not identical with, what the consumer apps show a signed-in person.");
  if (kinds.has("cli")) out.push("Codex CLI and Claude Code answers come from coding agents with their own instructions, not from chatgpt.com or claude.ai. Follow their trend from month to month; do not read them as what a customer sees.");
  return out;
}

function metricRow(name: string, m: VisibilityMetrics, nameWidth = 12): string {
  return `${name.padEnd(nameWidth)} ${rate(m.mentionRate).padEnd(17)} ${rate(m.citationRate).padEnd(17)} ${pct(m.sourceRate?.value).padEnd(11)} ${String(m.avgPosition ?? "n/a").padEnd(9)} ${pct(m.shareOfVoice)}`;
}

interface MetricRow {
  name: string;
  engine?: EngineId;
  metrics: VisibilityMetrics;
}

function metricRows(
  r: VisibilityReport, byChannel: Partial<Record<EngineKind, ChannelSummary>>, mixed: boolean,
): MetricRow[] {
  const rows: MetricRow[] = [];
  const ids = r.engines.map((engine) => engine.id);
  const addEngines = (engines: EngineId[]) => {
    for (const id of engines) {
      const metrics = r.summary.byEngine[id];
      if (metrics) rows.push({ name: SHORT[id], engine: id, metrics });
    }
  };
  if (mixed) {
    for (const channel of CHANNEL_ORDER) {
      const summary = byChannel[channel];
      if (summary) rows.push({ name: CHANNEL_ALL_LABEL[channel], metrics: summary.metrics });
      addEngines(summary?.engines ?? ids.filter((id) => ENGINES[id]?.kind === channel));
    }
  } else {
    rows.push({ name: "All engines", metrics: r.summary.overall });
    addEngines(ids);
  }
  return rows;
}

function bootstrapLines(rows: MetricRow[], markdown: boolean): string[] {
  const available = rows.filter((row) => row.metrics.questionBootstrap);
  if (!available.length) return [];
  const title = "95% bootstrap intervals by question";
  const lines = markdown
    ? ["", `## ${title}`, "", "| Scope | Questions | Mentioned | Cited | In sources |", "|---|---:|---|---|---|"]
    : ["", title, `${"Scope".padEnd(16)} Questions  Mentioned   Cited       In sources`];
  const range = (interval?: RateInterval) => interval ? `${pct(interval.low)}-${pct(interval.high)}` : "n/a";
  for (const { name, metrics } of available) {
    const { questions, intervals } = metrics.questionBootstrap!;
    const mention = range(intervals?.mentionRate);
    const cited = range(intervals?.citationRate);
    const source = range(intervals?.sourceRate);
    lines.push(markdown
      ? `| ${name} | ${questions} | ${mention} | ${cited} | ${source} |`
      : `${name.padEnd(16)} ${String(questions).padEnd(9)}  ${mention.padEnd(10)}  ${cited.padEnd(10)}  ${source}`);
  }
  lines.push("", "These ranges need at least two measured questions. With few questions they can be unstable. Equal question rates can give a zero-width range even with sparse data.");
  return lines;
}

const KIND_ORDER = ["discovery", "control", "brand"] as const;

/** Rates per kind of question and channel: discovery is the number to read for recommendations. */
function kindLines(r: VisibilityReport, markdown: boolean): string[] {
  const byKind = r.summary.byKind;
  if (!byKind) return [];
  const title = "By kind of question";
  const lines = markdown
    ? ["", `## ${title}`, "", "| Scope | Answers | Mentioned | Cited | In sources |", "|---|---:|---|---|---|"]
    : ["", title, `${"Scope".padEnd(24)} Answers  ${"Mentioned".padEnd(17)} ${"Cited".padEnd(17)} In sources`];
  for (const channel of CHANNEL_ORDER) {
    const perKind = byKind[channel];
    if (!perKind) continue;
    for (const kind of KIND_ORDER) {
      const m = perKind[kind];
      if (!m) continue;
      const scope = `${CHANNEL_LABEL[channel]}, ${kind}`;
      lines.push(markdown
        ? `| ${scope} | ${m.answers} | ${rate(m.mentionRate)} | ${rate(m.citationRate)} | ${rate(m.sourceRate)} |`
        : `${scope.padEnd(24)} ${String(m.answers).padEnd(7)}  ${rate(m.mentionRate).padEnd(17)} ${rate(m.citationRate).padEnd(17)} ${rate(m.sourceRate)}`);
    }
  }
  lines.push("", "Brand questions name you, so an answer that repeats your name to say it knows nothing about you still counts as a mention there: they measure recall, not discovery. Read the discovery rows for recommendations, and the answers themselves for what brand questions say about you.");
  return lines;
}

/** Question columns follow the summary table: API engines first, then CLI agents, in mixed reports. */
function questionColumns(engines: EngineId[], mixed: boolean): EngineId[] {
  if (!mixed) return engines;
  return CHANNEL_ORDER.flatMap((ch) => engines.filter((id) => (ENGINES[id]?.kind ?? "api") === ch));
}

function promptLabel(prompt: string, kind?: string): string {
  return kind && kind !== "legacy" ? `[${kind}] ${prompt}` : prompt;
}

function textCompetitors(heading: string, competitors: CompetitorSummary[]): string[] {
  if (!competitors.length) return [];
  const out = ["", heading];
  for (const c of competitors) {
    out.push(`  ${c.name.padEnd(24)} mentioned ${pct(c.mentionRate)}, cited ${pct(c.citationRate)}, share of voice ${pct(c.shareOfVoice)}`);
  }
  return out;
}

function textTopDomains(heading: string, topDomains: TopDomain[]): string[] {
  if (!topDomains.length) return [];
  const out = ["", heading];
  for (const d of topDomains.slice(0, 10)) {
    out.push(`  ${String(d.answers).padStart(4)}  ${d.domain}${d.owner === "you" ? "  (you)" : d.owner === "competitor" ? `  (${d.name})` : ""}`);
  }
  return out;
}

function markdownCompetitors(heading: string, competitors: CompetitorSummary[]): string[] {
  if (!competitors.length) return [];
  const out = ["", `## ${heading}`, "", "| Competitor | Mentioned | Cited | Share of voice |", "|---|---|---|---|"];
  for (const c of competitors) {
    out.push(`| ${c.name} | ${pct(c.mentionRate)} | ${pct(c.citationRate)} | ${pct(c.shareOfVoice)} |`);
  }
  return out;
}

function markdownTopDomains(heading: string, topDomains: TopDomain[]): string[] {
  if (!topDomains.length) return [];
  const out = ["", `## ${heading}`, "", "| Site | Answers citing it | Whose |", "|---|---|---|"];
  for (const d of topDomains) {
    out.push(`| ${d.domain} | ${d.answers} | ${d.owner === "you" ? "you" : d.owner === "competitor" ? d.name : ""} |`);
  }
  return out;
}

export function formatVisibilityText(r: VisibilityReport): string {
  const L: string[] = [];
  const engines = r.engines.map((e) => e.id);
  const byChannel = channelSummaries(r);
  const mixed = isMixedChannels(r, byChannel);
  const panelTag = r.panelVersion
    ? `  panel ${r.panelVersion}${r.panelHash ? ` (${r.panelHash.slice(0, 8)})` : ""}`
    : r.panelHash ? `  panel ${r.panelHash.slice(0, 8)}` : "";
  L.push(`geocheck visibility  ${r.brand} (${domainsLabel(r)})  ${r.createdAt.slice(0, 10)}${panelTag}`);
  if (r.counts) {
    if (isPartial(r)) {
      L.push(
        `${r.prompts.length} questions x ${engines.length} engines x ${r.runs} runs = ${r.counts.planned} planned, ` +
        `${r.counts.attempted} attempted, ${r.counts.completed} measured (${r.counts.httpCalls} provider calls)`,
      );
    } else {
      L.push(
        `${r.prompts.length} questions x ${engines.length} engines x ${r.runs} runs = ${r.counts.planned} slots, ` +
        `${r.counts.completed} answers (${r.counts.httpCalls} provider calls)`,
      );
    }
  } else {
    L.push(`${r.prompts.length} questions x ${engines.length} engines x ${r.runs} runs = ${r.results?.length ?? r.prompts.length * engines.length * r.runs} slots, ${r.summary.overall.answers} answers`);
  }
  L.push("");
  const nameWidth = mixed ? 16 : 12;
  L.push(`${"".padEnd(nameWidth)} ${"Mentioned".padEnd(17)} ${"Cited".padEnd(17)} ${"In sources".padEnd(11)} ${"Position".padEnd(9)} Share of voice`);
  const rows = metricRows(r, byChannel, mixed);
  for (const { name, metrics } of rows) L.push(metricRow(name, metrics, nameWidth));
  L.push("", "Ranges in brackets are 95% Wilson intervals.", ...bootstrapLines(rows, false), ...kindLines(r, false));

  if (mixed) {
    for (const ch of CHANNEL_ORDER) {
      const competitors = byChannel[ch]?.metrics.answers ? byChannel[ch]?.competitors : undefined;
      if (competitors?.length) L.push(...textCompetitors(`Competitors (${CHANNEL_LABEL[ch]})`, competitors));
    }
    for (const ch of CHANNEL_ORDER) {
      const topDomains = byChannel[ch]?.topDomains;
      if (topDomains?.length) L.push(...textTopDomains(`Most cited sites (${CHANNEL_LABEL[ch]})`, topDomains));
    }
  } else {
    L.push(...textCompetitors("Competitors", r.summary.competitors));
    L.push(...textTopDomains("Most cited sites", r.summary.topDomains));
  }

  const questionEngines = questionColumns(engines, mixed);
  L.push("", "By question (mentioned / answers)");
  for (const row of r.summary.byPrompt) {
    const cells = questionEngines.map((id) => {
      const c = row.byEngine[id] ?? { answers: 0, mentioned: 0, cited: 0 };
      return `${SHORT[id]} ${c.answers ? `${c.mentioned}/${c.answers}` : "n/a"}${c.cited ? ` (cited ${c.cited})` : ""}`;
    });
    L.push(`  ${promptLabel(row.prompt, row.promptKind)}`, `    ${cells.join("  ·  ")}`);
  }
  if (r.comparison) L.push("", ...comparisonLines(r));
  L.push("", "Notes", ...notes(r, byChannel, mixed).map((n) => `  - ${n}`));
  return L.join("\n");
}

function comparisonLines(r: VisibilityReport): string[] {
  const c = r.comparison!;
  const L = [`Compared with ${c.baselineDate.slice(0, 10)}`];
  for (const ch of c.changes) {
    const scope = scopeLabel(ch.scope);
    const sign = ch.delta > 0 ? "+" : "";
    L.push(`  ${scope.padEnd(12)} ${METRIC_LABEL[ch.metric].padEnd(11)} ${pct(ch.before)} -> ${pct(ch.after)}  ${sign}${ch.delta} pts${ch.delta === 0 ? "" : ch.significant ? "" : "  (within noise)"}`);
  }
  if (c.gained.length) L.push(`  Now mentioned in most answers: ${c.gained.join("; ")}`);
  if (c.lost.length) L.push(`  No longer mentioned in most answers: ${c.lost.join("; ")}`);
  if (c.byChannel) {
    for (const ch of CHANNEL_ORDER) {
      const entry = c.byChannel[ch];
      if (!entry) continue;
      if (entry.gained.length) L.push(`  Now mentioned in most answers (${CHANNEL_LABEL[ch]}): ${entry.gained.join("; ")}`);
      if (entry.lost.length) L.push(`  No longer mentioned in most answers (${CHANNEL_LABEL[ch]}): ${entry.lost.join("; ")}`);
    }
  }
  for (const w of c.warnings ?? []) L.push(`  Note: ${w}`);
  return L;
}

export function formatVisibilityMarkdown(r: VisibilityReport): string {
  const engines = r.engines.map((e) => e.id);
  const byChannel = channelSummaries(r);
  const mixed = isMixedChannels(r, byChannel);
  const L: string[] = [];
  L.push(`# AI visibility: ${r.brand}`, "");
  const countLine = r.counts
    ? isPartial(r)
      ? `${r.prompts.length} questions, ${engines.length} engines, ${r.runs} runs: ${r.counts.planned} planned, ${r.counts.attempted} attempted, ${r.counts.completed} measured (${r.counts.httpCalls} provider calls).`
      : `${r.prompts.length} questions, ${engines.length} engines, ${r.runs} runs: ${r.counts.planned} slots, ${r.counts.completed} answers (${r.counts.httpCalls} provider calls).`
    : `${r.prompts.length} questions, ${engines.length} engines, ${r.runs} runs: ${r.summary.overall.answers} answers.`;
  const panelMeta = r.panelVersion
    ? ` Panel \`${r.panelVersion}\`${r.panelHash ? ` (\`${r.panelHash.slice(0, 8)}\`)` : ""}.`
    : r.panelHash ? ` Panel \`${r.panelHash.slice(0, 8)}\`.` : "";
  L.push(`Domain \`${domainsLabel(r)}\`, ${r.createdAt.slice(0, 10)}. ${countLine}${panelMeta}`, "");
  L.push("| | Mentioned | Cited | In sources | Avg position | Share of voice |", "|---|---|---|---|---|---|");
  const row = (name: string, m: VisibilityMetrics) => `| ${name} | ${rate(m.mentionRate)} | ${rate(m.citationRate)} | ${pct(m.sourceRate?.value)} | ${m.avgPosition ?? "n/a"} | ${pct(m.shareOfVoice)} |`;
  const rows = metricRows(r, byChannel, mixed);
  for (const { name, engine, metrics } of rows) {
    const info = r.engines.find((e) => e.id === engine);
    const label = info
      ? `${ENGINES[info.id].label} \`${info.model}\`${info.cliVersion ? ` (${info.cliVersion})` : ""}`
      : `**${name}**`;
    L.push(row(label, metrics));
  }
  L.push("", "Ranges in brackets are 95% Wilson intervals.", ...bootstrapLines(rows, true), ...kindLines(r, true));
  if (mixed) {
    for (const ch of CHANNEL_ORDER) {
      const competitors = byChannel[ch]?.metrics.answers ? byChannel[ch]?.competitors : undefined;
      if (competitors?.length) L.push(...markdownCompetitors(`Competitors (${CHANNEL_LABEL[ch]})`, competitors));
    }
    for (const ch of CHANNEL_ORDER) {
      const topDomains = byChannel[ch]?.topDomains;
      if (topDomains?.length) L.push(...markdownTopDomains(`Most cited sites (${CHANNEL_LABEL[ch]})`, topDomains));
    }
  } else {
    L.push(...markdownCompetitors("Competitors", r.summary.competitors));
    L.push(...markdownTopDomains("Most cited sites", r.summary.topDomains));
  }
  const questionEngines = questionColumns(engines, mixed);
  L.push("", "## By question", "", `| Question | ${questionEngines.map((id) => SHORT[id]).join(" | ")} |`, `|---|${questionEngines.map(() => "---").join("|")}|`);
  for (const p of r.summary.byPrompt) {
    L.push(`| ${promptLabel(p.prompt, p.promptKind).replace(/\|/g, "\\|")} | ${questionEngines.map((id) => {
      const c = p.byEngine[id] ?? { answers: 0, mentioned: 0, cited: 0 };
      return c.answers ? `${c.mentioned}/${c.answers}${c.cited ? `, cited ${c.cited}` : ""}` : "n/a";
    }).join(" | ")} |`);
  }
  if (r.comparison) L.push("", "## Changes", "", ...comparisonLines(r).slice(1).map((l) => `- ${l.trim()}`));
  L.push("", "## Notes", "", ...notes(r, byChannel, mixed).map((n) => `- ${n}`));
  return L.join("\n");
}
