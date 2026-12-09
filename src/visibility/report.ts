import { ENGINES } from "./engines.js";
import type { EngineId, Rate, VisibilityMetrics, VisibilityReport } from "./types.js";

const SHORT: Record<EngineId, string> = { openai: "ChatGPT", perplexity: "Perplexity", gemini: "Gemini", anthropic: "Claude", codex: "Codex CLI", "claude-code": "Claude Code" };
const METRIC_LABEL = { mentionRate: "mentioned", citationRate: "cited", sourceRate: "in sources" } as const;

const pct = (x: number | null | undefined) => (x === null || x === undefined ? "n/a" : `${Math.round(x * 100)}%`);
const rate = (r: Rate | null) => (r ? `${pct(r.value)} (${pct(r.low)}-${pct(r.high)})` : "n/a");

function domainsLabel(r: VisibilityReport): string {
  return [r.domain, ...(r.domains ?? [])].join(", ");
}

function isPartial(r: VisibilityReport): boolean {
  const c = r.counts;
  return Boolean(
    c && (c.stoppedByCap || c.rateLimited > 0 || c.pending > 0 || c.skippedByCap > 0 || c.deferredByRateLimit > 0 || c.attempted < c.planned),
  );
}

function notes(r: VisibilityReport): string[] {
  const out: string[] = [];
  const n = r.summary.overall.answers;
  if (n < 30) out.push(`Only ${n} answers: the ranges in brackets are wide. Use more questions or --runs 3 for a baseline you can compare against.`);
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
    out.push("Panel includes typed control or brand prompts alongside discovery prompts; inspect per-question rows alongside overall rates.");
  }
  const kinds = new Set(r.engines.map((e) => ENGINES[e.id]?.kind));
  if (kinds.has("api")) out.push("API answers come from the providers' APIs with web search on. They are close to, not identical with, what the consumer apps show a signed-in person.");
  if (kinds.has("cli")) out.push("Codex CLI and Claude Code answers come from coding agents with their own instructions, not from chatgpt.com or claude.ai. Follow their trend from month to month; do not read them as what a customer sees.");
  return out;
}

function metricRow(name: string, m: VisibilityMetrics): string {
  return `${name.padEnd(12)} ${rate(m.mentionRate).padEnd(17)} ${rate(m.citationRate).padEnd(17)} ${pct(m.sourceRate?.value).padEnd(11)} ${String(m.avgPosition ?? "n/a").padEnd(9)} ${pct(m.shareOfVoice)}`;
}

function promptLabel(prompt: string, kind?: string): string {
  return kind && kind !== "legacy" ? `[${kind}] ${prompt}` : prompt;
}

export function formatVisibilityText(r: VisibilityReport): string {
  const L: string[] = [];
  const engines = r.engines.map((e) => e.id);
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
    L.push(`${r.prompts.length} questions x ${engines.length} engines x ${r.runs} runs = ${r.results.length} slots, ${r.summary.overall.answers} answers`);
  }
  L.push("");
  L.push(`${"".padEnd(12)} ${"Mentioned".padEnd(17)} ${"Cited".padEnd(17)} ${"In sources".padEnd(11)} ${"Position".padEnd(9)} Share of voice`);
  L.push(metricRow("All engines", r.summary.overall));
  for (const id of engines) L.push(metricRow(SHORT[id], r.summary.byEngine[id]!));

  if (r.summary.competitors.length) {
    L.push("", "Competitors");
    for (const c of r.summary.competitors) L.push(`  ${c.name.padEnd(24)} mentioned ${pct(c.mentionRate)}, cited ${pct(c.citationRate)}, share of voice ${pct(c.shareOfVoice)}`);
  }
  if (r.summary.topDomains.length) {
    L.push("", "Most cited sites");
    for (const d of r.summary.topDomains.slice(0, 10)) L.push(`  ${String(d.answers).padStart(4)}  ${d.domain}${d.owner === "you" ? "  (you)" : d.owner === "competitor" ? `  (${d.name})` : ""}`);
  }
  L.push("", "By question (mentioned / answers)");
  for (const row of r.summary.byPrompt) {
    const cells = engines.map((id) => {
      const c = row.byEngine[id]!;
      return `${SHORT[id]} ${c.answers ? `${c.mentioned}/${c.answers}` : "n/a"}${c.cited ? ` (cited ${c.cited})` : ""}`;
    });
    L.push(`  ${promptLabel(row.prompt, row.promptKind)}`, `    ${cells.join("  ·  ")}`);
  }
  if (r.comparison) L.push("", ...comparisonLines(r));
  L.push("", "Notes", ...notes(r).map((n) => `  - ${n}`));
  return L.join("\n");
}

function comparisonLines(r: VisibilityReport): string[] {
  const c = r.comparison!;
  const L = [`Compared with ${c.baselineDate.slice(0, 10)}`];
  for (const ch of c.changes) {
    const scope = ch.scope === "overall" ? "All engines" : SHORT[ch.scope];
    const sign = ch.delta > 0 ? "+" : "";
    L.push(`  ${scope.padEnd(12)} ${METRIC_LABEL[ch.metric].padEnd(11)} ${pct(ch.before)} -> ${pct(ch.after)}  ${sign}${ch.delta} pts${ch.delta === 0 ? "" : ch.significant ? "" : "  (within noise)"}`);
  }
  if (c.gained.length) L.push(`  Now mentioned in most answers: ${c.gained.join("; ")}`);
  if (c.lost.length) L.push(`  No longer mentioned in most answers: ${c.lost.join("; ")}`);
  for (const w of c.warnings ?? []) L.push(`  Note: ${w}`);
  return L;
}

export function formatVisibilityMarkdown(r: VisibilityReport): string {
  const engines = r.engines.map((e) => e.id);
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
  L.push(row("**All engines**", r.summary.overall));
  for (const id of engines) {
    const info = r.engines.find((e) => e.id === id)!;
    const versionSuffix = info.cliVersion ? ` (${info.cliVersion})` : "";
    L.push(row(`${ENGINES[id].label} \`${info.model}\`${versionSuffix}`, r.summary.byEngine[id]!));
  }
  L.push("", "Ranges in brackets are 95% intervals.");
  if (r.summary.competitors.length) {
    L.push("", "## Competitors", "", "| Competitor | Mentioned | Cited | Share of voice |", "|---|---|---|---|");
    for (const c of r.summary.competitors) L.push(`| ${c.name} | ${pct(c.mentionRate)} | ${pct(c.citationRate)} | ${pct(c.shareOfVoice)} |`);
  }
  if (r.summary.topDomains.length) {
    L.push("", "## Most cited sites", "", "| Site | Answers citing it | Whose |", "|---|---|---|");
    for (const d of r.summary.topDomains) L.push(`| ${d.domain} | ${d.answers} | ${d.owner === "you" ? "you" : d.owner === "competitor" ? d.name : ""} |`);
  }
  L.push("", "## By question", "", `| Question | ${engines.map((id) => SHORT[id]).join(" | ")} |`, `|---|${engines.map(() => "---").join("|")}|`);
  for (const p of r.summary.byPrompt) {
    L.push(`| ${promptLabel(p.prompt, p.promptKind).replace(/\|/g, "\\|")} | ${engines.map((id) => {
      const c = p.byEngine[id]!;
      return c.answers ? `${c.mentioned}/${c.answers}${c.cited ? `, cited ${c.cited}` : ""}` : "n/a";
    }).join(" | ")} |`);
  }
  if (r.comparison) L.push("", "## Changes", "", ...comparisonLines(r).slice(1).map((l) => `- ${l.trim()}`));
  L.push("", "## Notes", "", ...notes(r).map((n) => `- ${n}`));
  return L.join("\n");
}
