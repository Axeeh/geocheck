import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { AI_REFERRERS, ga4SourceRegex } from "./ai-agents.js";
import { analyzeLogFiles, formatLogsMarkdown, formatLogsText } from "./logs.js";
import { compareVisibility } from "./visibility/analyze.js";
import { API_ENGINE_IDS, CLI_ENGINE_IDS, ENGINE_IDS, EXAMPLE_CONFIG, readVisibilityConfig } from "./visibility/config.js";
import { findCommand } from "./visibility/cli-engines.js";
import { ENGINES, engineKey } from "./visibility/engines.js";
import { formatVisibilityMarkdown, formatVisibilityText } from "./visibility/report.js";
import { NothingMeasuredError, plannedCalls, runVisibility } from "./visibility/run.js";
import type { EngineId, VisibilityConfig, VisibilityReport } from "./visibility/types.js";

const EXIT = { ok: 0, nothing: 2, usage: 3 } as const;

function usage(message: string, command: string): number {
  process.stderr.write(`${message}\n\nRun geocheck ${command} --help for usage.\n`);
  return EXIT.usage;
}

function positiveInt(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`--${name} must be a positive integer, got "${value}"`);
  return n;
}

function emit(text: string, output: string | undefined, summary: string): void {
  if (output) {
    writeFileSync(output, text + "\n");
    process.stdout.write(`${summary}\nReport written to ${output}\n`);
  } else {
    process.stdout.write(text + "\n");
  }
}

export const VISIBILITY_HELP = `geocheck visibility <config.json> [options]
Ask AI answer engines the questions your customers ask and measure how often
they name you, cite your site, and who they name instead.

  geocheck visibility --init > visibility.json   Write an example config to edit

Options
  --engines <list>          openai, perplexity, gemini, anthropic, codex,
                            claude-code (default: every API engine with a key
                            in the environment)
  --model <engine=id>       Model for an engine, repeatable (e.g. openai=<model id>)
  --runs <n>                Times each question is asked per engine (default: 1;
                            use 3 for a baseline, answers vary between runs)
  --concurrency <n>         Parallel calls (default: 3 for APIs, 1 for CLIs)
  --timeout <ms>            Per-call timeout (default: 120000 for APIs,
                            300000 for the CLIs)
  --format <text|md|json>   Output format (default: text)
  -o, --output <file>       Write the report to a file
  --baseline <file>         Compare with a previous --format json visibility report
  --dry-run                 Show the plan and the number of calls, call nothing
  --quiet                   No progress messages

API keys (read from the environment, never from the config)
  OPENAI_API_KEY  PERPLEXITY_API_KEY  GEMINI_API_KEY (or GOOGLE_API_KEY)  ANTHROPIC_API_KEY

Without API keys: --engines codex,claude-code runs the Codex and Claude Code
CLIs you are signed in to, with small models (gpt-6.1-terra, sonnet; the
lightest: --model codex=gpt-6-luna --model claude-code=haiku). Calls use your
ChatGPT or Claude subscription limits, not per-call billing. Answers come from coding agents, not from
chatgpt.com or claude.ai: compare them month to month, with each other only
loosely.

Exit codes: 0 done, 2 no engine answered (nothing measured), 3 wrong usage.
`;

/** An API engine needs its key, a CLI engine needs its command on PATH. */
function ready(e: EngineId): boolean {
  const spec = ENGINES[e];
  return spec.kind === "cli" ? Boolean(findCommand(spec.command!)) : Boolean(engineKey(e));
}

function notReady(e: EngineId): string {
  const spec = ENGINES[e];
  return spec.kind === "cli" ? `the ${spec.command} CLI is not installed or not on PATH` : `no API key, set ${spec.envKeys.join(" or ")}`;
}

export async function visibilityCommand(argv: string[], version: string): Promise<number> {
  let v, positionals: string[];
  try {
    ({ values: v, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        init: { type: "boolean", default: false },
        engines: { type: "string" },
        model: { type: "string", multiple: true },
        runs: { type: "string" },
        concurrency: { type: "string" },
        timeout: { type: "string" },
        format: { type: "string", default: "text" },
        output: { type: "string", short: "o" },
        baseline: { type: "string" },
        "dry-run": { type: "boolean", default: false },
        quiet: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    }));
  } catch (e) {
    return usage((e as Error).message, "visibility");
  }
  if (v.help) { process.stdout.write(VISIBILITY_HELP); return EXIT.ok; }
  if (v.init) { process.stdout.write(JSON.stringify(EXAMPLE_CONFIG, null, 2) + "\n"); return EXIT.ok; }

  let config: VisibilityConfig, runs: number, concurrency: number, timeoutMs: number | undefined;
  let baseline: VisibilityReport | undefined;
  const models: Partial<Record<EngineId, string>> = {};
  let engines: EngineId[];
  try {
    if (positionals.length !== 1) throw new Error("Pass exactly one config file. Start from: geocheck visibility --init > visibility.json");
    if (!existsSync(positionals[0])) throw new Error(`Config file not found: ${positionals[0]}`);
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(positionals[0], "utf8")); } catch (e) { throw new Error(`${positionals[0]} is not valid JSON: ${(e as Error).message}`); }
    config = readVisibilityConfig(raw);
    if (!["text", "md", "json"].includes(v.format!)) throw new Error(`--format must be text, md or json, got "${v.format}"`);
    runs = positiveInt("runs", v.runs, 1);
    timeoutMs = v.timeout === undefined ? undefined : positiveInt("timeout", v.timeout, 0);
    for (const pair of v.model ?? []) {
      const [engine, id] = pair.split("=");
      if (!ENGINE_IDS.includes(engine as EngineId) || !id) throw new Error(`--model must look like openai=<model id>, got "${pair}"`);
      models[engine as EngineId] = id;
    }
    if (v.engines) {
      engines = [...new Set(v.engines.split(",").map((s) => s.trim()).filter(Boolean))] as EngineId[];
      const bad = engines.filter((e) => !ENGINE_IDS.includes(e));
      if (bad.length || !engines.length) throw new Error(`--engines accepts ${ENGINE_IDS.join(", ")}, got "${v.engines}"`);
      const missing = engines.filter((e) => !ready(e));
      if (missing.length && !v["dry-run"]) throw new Error(missing.map((e) => `${e}: ${notReady(e)}.`).join(" "));
    } else {
      engines = API_ENGINE_IDS.filter((e) => engineKey(e));
      if (!engines.length && !v["dry-run"]) {
        throw new Error(`No API key found. Set at least one of ${API_ENGINE_IDS.map((e) => ENGINES[e].envKeys[0]).join(", ")}, or use your subscriptions with --engines ${CLI_ENGINE_IDS.join(",")} (the codex and claude CLIs, signed in).`);
      }
      if (!engines.length) engines = [...API_ENGINE_IDS];
    }
    concurrency = positiveInt("concurrency", v.concurrency, engines.some((e) => ENGINES[e].kind === "cli") ? 1 : 3);
    if (v.baseline) {
      const b = JSON.parse(readFileSync(v.baseline, "utf8")) as VisibilityReport;
      if (b?.kind !== "visibility" || !b.summary) throw new Error("--baseline must be a geocheck visibility report saved with --format json.");
      if (b.domain !== config.domain) throw new Error(`The baseline is for ${b.domain}, the config is for ${config.domain}: different domains cannot be compared.`);
      baseline = b;
    }
  } catch (e) {
    return usage((e as Error).message, "visibility");
  }

  const modelFor = (e: EngineId) => models[e] ?? config.models?.[e] ?? ENGINES[e].defaultModel;
  if (v["dry-run"]) {
    const lines = [
      `Plan for ${config.brand} (${config.domain})`,
      ...engines.map((e) => `  ${ENGINES[e].label.padEnd(40)} model ${modelFor(e)}${ready(e) ? "" : `  (${notReady(e)})`}`),
      `${config.prompts.length} questions x ${engines.length} engines x ${runs} runs = ${plannedCalls(config, engines.length, runs)} calls.`,
      ...(engines.some((e) => ENGINES[e].kind === "api") ? ["API calls are billed by their provider, web search included."] : []),
      ...(engines.some((e) => ENGINES[e].kind === "cli") ? ["CLI calls use your subscription's usage limits: no per-call billing, but a long run can use up a 5-hour window."] : []),
    ];
    process.stdout.write(lines.join("\n") + "\n");
    return EXIT.ok;
  }

  const interactive = Boolean(process.stderr.isTTY) && !v.quiet;
  let report: VisibilityReport;
  try {
    report = await runVisibility({
      config,
      engines: engines.map((id) => ({ id, apiKey: engineKey(id) ?? "", model: modelFor(id) })),
      runs,
      concurrency,
      timeoutMs,
      version,
      onProgress: interactive ? (done, total, r) => process.stderr.write(`\x1b[2K\r  ${done}/${total} ${r.engine}: ${r.prompt.slice(0, 60)}`) : undefined,
    });
  } catch (e) {
    if (interactive) process.stderr.write("\x1b[2K\r");
    if (e instanceof NothingMeasuredError) { process.stderr.write(`${e.message}\n`); return EXIT.nothing; }
    throw e;
  }
  if (interactive) process.stderr.write("\x1b[2K\r");
  if (baseline) {
    try { report.comparison = compareVisibility(baseline, report); } catch (e) { return usage((e as Error).message, "visibility"); }
  }
  const text = v.format === "json" ? JSON.stringify(report, null, 2) : v.format === "md" ? formatVisibilityMarkdown(report) : formatVisibilityText(report);
  const o = report.summary.overall;
  emit(text, v.output, `${report.brand}: mentioned in ${o.mentionRate ? Math.round(o.mentionRate.value * 100) : 0}% of ${o.answers} answers, cited in ${o.citationRate ? Math.round(o.citationRate.value * 100) : 0}%.`);
  return EXIT.ok;
}

export const LOGS_HELP = `geocheck logs <file...> [options]
Read server access logs and count AI crawlers, live-answer fetches and visits
from AI assistants. Reads the combined log format and JSON lines (Cloudflare,
Vercel, Netlify log drains, nginx JSON...). Files may be .gz; "-" reads stdin.

Options
  --format <text|md|json>   Output format (default: text)
  -o, --output <file>       Write the report to a file
`;

export async function logsCommand(argv: string[]): Promise<number> {
  let v, positionals: string[];
  try {
    ({ values: v, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        format: { type: "string", default: "text" },
        output: { type: "string", short: "o" },
        help: { type: "boolean", short: "h", default: false },
      },
    }));
    if (v.help) { process.stdout.write(LOGS_HELP); return EXIT.ok; }
    if (!positionals.length) throw new Error("Pass at least one log file, or - for stdin.");
    if (!["text", "md", "json"].includes(v.format!)) throw new Error(`--format must be text, md or json, got "${v.format}"`);
    const missing = positionals.filter((p) => p !== "-" && !existsSync(p));
    if (missing.length) throw new Error(`File not found: ${missing.join(", ")}`);
  } catch (e) {
    return usage((e as Error).message, "logs");
  }
  const report = await analyzeLogFiles(positionals);
  const text = v.format === "json" ? JSON.stringify(report, null, 2) : v.format === "md" ? formatLogsMarkdown(report) : formatLogsText(report);
  emit(text, v.output, `${report.lines} requests: ${report.byKind.search} AI search, ${report.byKind.user} live-answer fetches, ${report.referrals.reduce((n, r) => n + r.visits, 0)} visits from AI assistants.`);
  return EXIT.ok;
}

export const GA4_HELP = `geocheck ga4
Print the regular expression and the steps to group visits from AI assistants
(ChatGPT, Perplexity, Gemini, Copilot, Claude...) in their own GA4 channel.
`;

export function ga4Command(argv: string[]): number {
  if (argv.includes("-h") || argv.includes("--help")) { process.stdout.write(GA4_HELP); return EXIT.ok; }
  if (argv.length) return usage(`Unexpected argument: ${argv[0]}`, "ga4");
  const regex = ga4SourceRegex();
  process.stdout.write(`Regex for "Session source" (matches ${AI_REFERRERS.map((r) => r.source).join(", ")}):

${regex}

In Google Analytics 4:
  1. Admin > Data display > Channel groups > Create new channel group.
  2. Add new channel, name it "AI assistants".
  3. Condition: Session source, matches regex, paste the regex above.
  4. Drag "AI assistants" above "Referral" (channels are matched top to bottom). Save.
  5. In Reports > Acquisition > Traffic acquisition, switch the primary dimension
     to the new channel group. Add Key events to see the leads they bring.

Channel groups apply to past data too. The count is a floor: apps and some
browsers send no referrer, and Google AI Overviews / AI Mode visits arrive as
"google / organic" and cannot be separated.
`);
  return EXIT.ok;
}
