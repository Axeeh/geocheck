#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { runAudit, UnreachableError } from "./audit.js";
import { DEFAULT_PORT, startDashboardServer } from "./server.js";
import { formatMarkdown } from "./report/markdown.js";
import { formatText } from "./report/text.js";
import { formatHtml } from "./report/html.js";
import { compareAudits, readBaseline } from "./compare.js";
import { normalizeUrl } from "./target.js";
import { evalCommand, ga4Command, labelCommand, logsCommand, visibilityCommand } from "./commands.js";
import type { AuditResult, Severity } from "./types.js";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

/** Exit codes: 0 done, 1 a --fail-on or --min-score threshold was hit, 2 site unreachable, 3 usage error. */
const EXIT = { ok: 0, threshold: 1, unreachable: 2, usage: 3 } as const;

const HELP = `geocheck ${version}
How findable is a website on Google and in AI answer engines?

Usage
  geocheck <url> [options]
  geocheck serve [--port 4747] [--no-open]   Open the interactive dashboard
  geocheck visibility <config.json>          Ask AI engines your customers' questions:
                                             are you named, cited, or someone else?
  geocheck label <report.json>               Read the answers and say who they name
  geocheck eval <report.json>                How often the matching agrees with
                                             your labels
  geocheck logs <access.log...>              AI crawlers, live-answer fetches and
                                             visits from AI assistants in server logs
  geocheck ga4                               GA4 channel for visits from AI assistants

Options
  --format <text|md|json|html> Output format (default: text)
  -o, --output <file>       Write the report to a file; a short summary still prints
  --max-pages <n>           Pages to parse (default: 30)
  --max-check <n>           Sitemap URLs to status-check (default: 200)
  --phone-prefix <+cc>      Country prefix for local phone numbers, e.g. +39
  --fail-on <level>         Exit 1 if an issue at this severity or above exists:
                            high, medium, low (default: never)
  --min-score <n>           Exit 1 if the overall score is below n
  --baseline <file>         Compare with a previous --format json report
  --fail-on-new <level>     With --baseline, fail only on new or escalated issues
                            at high, medium or low (independent of --fail-on)
  --pagespeed               Add PageSpeed Insights mobile scores for the home page
                            (uses PAGESPEED_API_KEY from the environment if set)
  --timeout <ms>            Per-request timeout (default: 15000)
  --quiet                   No progress messages
  -h, --help                Show this help
  -v, --version             Show the version

Dashboard (geocheck serve)
  Runs on 127.0.0.1 only. Type a site, a localhost URL or a folder on disk
  and get two separate 0-100 scores, SEO and GEO, with what to fix first.
  The AI visibility section asks AI engines your customers' questions, after
  you confirm the number of calls, and keeps the trend over time.
  --port <n>                Port (default: 4747)
  --no-open                 Do not open the browser
  --history-dir <dir>       Where reports are kept (default: ~/.geocheck/history)

Run geocheck <command> --help for the options of visibility, label, eval,
logs and ga4.

Examples
  geocheck serve
  geocheck example.com
  geocheck http://localhost:4321 --max-pages 50
  geocheck https://example.com --format md -o report.md --fail-on high
`;

const SEVERITY_RANK: Record<Severity, number> = { high: 3, medium: 2, low: 1, info: 0 };

function positiveInt(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`--${name} must be a positive integer, got "${value}"`);
  return n;
}

function render(result: AuditResult, format: string, color: boolean): string {
  if (format === "json") return JSON.stringify(result, null, 2);
  if (format === "md") return formatMarkdown(result);
  if (format === "html") return formatHtml(result);
  return formatText(result, { color });
}

export async function main(argv: string[]): Promise<number> {
  if (argv[0] === "serve") return serve(argv.slice(1));
  if (argv[0] === "visibility") return visibilityCommand(argv.slice(1), version);
  if (argv[0] === "label") return labelCommand(argv.slice(1));
  if (argv[0] === "eval") return evalCommand(argv.slice(1), version);
  if (argv[0] === "logs") return logsCommand(argv.slice(1));
  if (argv[0] === "ga4") return ga4Command(argv.slice(1));
  let args;
  try {
    args = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        format: { type: "string", default: "text" },
        output: { type: "string", short: "o" },
        "max-pages": { type: "string" },
        "max-check": { type: "string" },
        "phone-prefix": { type: "string" },
        "fail-on": { type: "string", default: "never" },
        "min-score": { type: "string" },
        baseline: { type: "string" },
        "fail-on-new": { type: "string" },
        pagespeed: { type: "boolean", default: false },
        timeout: { type: "string" },
        quiet: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n\nRun geocheck --help for usage.\n`);
    return EXIT.usage;
  }
  const { values: v, positionals } = args;
  if (v.help) {
    process.stdout.write(HELP);
    return EXIT.ok;
  }
  if (v.version) {
    process.stdout.write(`${version}\n`);
    return EXIT.ok;
  }

  let url: string;
  let maxPages: number, maxCheck: number, timeoutMs: number;
  let minScore: number | undefined;
  let baseline: AuditResult | undefined;
  try {
    if (positionals.length !== 1) throw new Error("Pass exactly one URL.");
    url = normalizeUrl(positionals[0]);
    if (!["text", "md", "json", "html"].includes(v.format!)) throw new Error(`--format must be text, md, json or html, got "${v.format}"`);
    if (!["never", "high", "medium", "low"].includes(v["fail-on"]!)) throw new Error(`--fail-on must be high, medium, low or never, got "${v["fail-on"]}"`);
    if (v["phone-prefix"] && !/^\+\d{1,4}$/.test(v["phone-prefix"])) throw new Error(`--phone-prefix must look like +39, got "${v["phone-prefix"]}"`);
    maxPages = positiveInt("max-pages", v["max-pages"], 30);
    maxCheck = positiveInt("max-check", v["max-check"], 200);
    timeoutMs = positiveInt("timeout", v.timeout, 15000);
    if (v["min-score"] !== undefined) {
      minScore = Number(v["min-score"]);
      if (!Number.isFinite(minScore) || minScore < 0 || minScore > 100) throw new Error(`--min-score must be between 0 and 100, got "${v["min-score"]}"`);
    }
    if (v["fail-on-new"] && !["high", "medium", "low"].includes(v["fail-on-new"])) throw new Error("--fail-on-new must be high, medium or low.");
    if (v["fail-on-new"] && !v.baseline) throw new Error("--fail-on-new requires --baseline.");
    if (v.baseline) baseline = readBaseline(JSON.parse(readFileSync(v.baseline, "utf8")));
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n\nRun geocheck --help for usage.\n`);
    return EXIT.usage;
  }

  const interactive = Boolean(process.stderr.isTTY) && !v.quiet;
  const color = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
  let result: AuditResult;
  try {
    result = await runAudit({
      url,
      maxPages,
      maxCheck,
      timeoutMs,
      phonePrefix: v["phone-prefix"],
      pageSpeed: v.pagespeed,
      pageSpeedKey: process.env.PAGESPEED_API_KEY,
      onProgress: interactive ? (m) => process.stderr.write(`\x1b[2K\r  checking ${m.slice(0, 90)}`) : undefined,
    });
  } catch (e) {
    if (interactive) process.stderr.write("\x1b[2K\r");
    if (e instanceof UnreachableError) {
      process.stderr.write(`${e.message}\n`);
      return EXIT.unreachable;
    }
    throw e;
  }
  if (interactive) process.stderr.write("\x1b[2K\r");

  if (baseline) {
    try { result.comparison = compareAudits(baseline, result); }
    catch (e) { process.stderr.write(`${(e as Error).message}\n`); return EXIT.usage; }
  }

  if (v.output) {
    writeFileSync(v.output, render(result, v.format!, false) + "\n");
    process.stdout.write(formatText(result, { color, limit: 5 }) + `\n\nReport written to ${v.output}\n`);
  } else {
    process.stdout.write(render(result, v.format!, color) + "\n");
  }

  const failOn = v["fail-on"] as Severity | "never";
  if (failOn !== "never" && result.issues.some((i) => SEVERITY_RANK[i.severity] >= SEVERITY_RANK[failOn])) return EXIT.threshold;
  if (minScore !== undefined && result.score.overall < minScore) return EXIT.threshold;
  if (v["fail-on-new"] && result.comparison) {
    const rank = SEVERITY_RANK[v["fail-on-new"] as Severity];
    if (result.comparison.added.some((i) => SEVERITY_RANK[i.severity] >= rank) ||
      result.comparison.changed.some((i) => SEVERITY_RANK[i.after.severity] >= rank && SEVERITY_RANK[i.after.severity] > SEVERITY_RANK[i.before.severity])) return EXIT.threshold;
  }
  return EXIT.ok;
}

function openBrowser(url: string): void {
  const [cmd, args] = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
    : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true, windowsHide: true }).on("error", () => {}).unref();
  } catch {
    /* no browser available: the URL is printed anyway */
  }
}

async function serve(argv: string[]): Promise<number> {
  let v;
  try {
    v = parseArgs({
      args: argv,
      options: {
        port: { type: "string" },
        "no-open": { type: "boolean", default: false },
        "history-dir": { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    }).values;
    if (v.help) { process.stdout.write(HELP); return EXIT.ok; }
  } catch (e) {
    process.stderr.write(`${(e as Error).message}

Run geocheck --help for usage.
`);
    return EXIT.usage;
  }
  let port: number;
  try {
    port = v.port === undefined ? DEFAULT_PORT : Number(v.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port must be between 0 and 65535, got "${v.port}"`);
  } catch (e) {
    process.stderr.write(`${(e as Error).message}
`);
    return EXIT.usage;
  }
  let dash;
  try {
    dash = await startDashboardServer({
      port,
      historyDir: v["history-dir"],
      version,
      log: (line) => process.stderr.write(`  ${line}
`),
    });
  } catch (e) {
    const code = (e as { code?: string }).code;
    process.stderr.write(code === "EADDRINUSE"
      ? `Port ${port} is busy. Is geocheck serve already running? Try --port ${port + 1}.
`
      : `Could not start the dashboard: ${(e as Error).message}
`);
    return EXIT.usage;
  }
  process.stdout.write(`geocheck ${version} dashboard: ${dash.url}
Press Ctrl+C to stop.
`);
  if (!v["no-open"]) openBrowser(dash.url);
  await new Promise<void>((resolve) => {
    const stop = () => { void dash.close().then(resolve); };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return EXIT.ok;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    process.stderr.write(`geocheck crashed: ${(e as Error).stack ?? e}\n`);
    process.exitCode = 70;
  },
);
