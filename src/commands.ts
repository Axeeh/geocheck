import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { AI_REFERRERS, ga4SourceRegex } from "./ai-agents.js";
import { readVisibilityReport } from "./dashboard/visibility-view.js";
import { analyzeLogFiles, formatLogsMarkdown, formatLogsText } from "./logs.js";
import { loadIpRanges } from "./ip-ranges.js";
import { compareVisibility } from "./visibility/analyze.js";
import { API_ENGINE_IDS, CLI_ENGINE_IDS, computePanelHash, ENGINE_IDS, EXAMPLE_CONFIG, readVisibilityConfig } from "./visibility/config.js";
import { ENGINES, engineKey, resolveLocationMode } from "./visibility/engines.js";
import { assertSameSubject, createLabels, evaluateLabels, labelAnswers, labelQueue, labelTemplate, mergeLabels, oneLine, readLabels, type LabelIO } from "./visibility/labels.js";
import { formatEvaluationMarkdown, formatEvaluationText } from "./visibility/label-report.js";
import { engineMissing, engineReady } from "./visibility/ready.js";
import { CHANNEL_LABEL, formatVisibilityMarkdown, formatVisibilityText } from "./visibility/report.js";
import { NothingMeasuredError, plannedCalls, runVisibility } from "./visibility/run.js";
import { VisibilityStoreError } from "./visibility/store.js";
import type { EngineId, VisibilityConfig, VisibilityLabels, VisibilityReport } from "./visibility/types.js";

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

function parseEngines(list: string): EngineId[] {
  const engines = [...new Set(list.split(",").map((s) => s.trim()).filter(Boolean))] as EngineId[];
  if (!engines.length || engines.some((e) => !ENGINE_IDS.includes(e))) throw new Error(`--engines accepts ${ENGINE_IDS.join(", ")}, got "${list}"`);
  return engines;
}

function readJson(path: string, what: string): unknown {
  if (!existsSync(path)) throw new Error(`${what} not found: ${path}`);
  try { return JSON.parse(readFileSync(path, "utf8")); } catch (e) { throw new Error(`${path} is not valid JSON: ${(e as Error).message}`); }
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
  --dir <path>              Save and resume answers atomically in a directory
                            (manifest.json, .lock, per-answer files; retries = 0)
  --max-calls <n>           Stop after at most <n> provider calls in this run
                            (counts retries and multi-turn HTTP continuations)
  --retry-errors            With --dir, re-run slots stored as error or pending
                            (rate-limited slots resume automatically)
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

function stripWinExtendedPrefix(p: string): string {
  if (/^\\\\\?\\UNC\\/i.test(p)) return `\\\\${p.slice(8)}`;
  return p.replace(/^\\\\\?\\/, "");
}

function normalizeWinSegment(segment: string): string {
  // Strip NTFS Alternate Data Stream suffixes (e.g. manifest.json::$DATA) and trailing dots/spaces.
  const colon = segment.indexOf(":");
  const base = colon >= 0 ? segment.slice(0, colon) : segment;
  return base.replace(/[. ]+$/, "");
}

/**
 * Resolve symlinks, Windows junctions, NTFS alternate data streams and \\?\ prefixes
 * across existing ancestor directories so path aliasing cannot bypass store protection.
 */
function canonicalPath(target: string): string {
  const cleaned = process.platform === "win32" ? stripWinExtendedPrefix(target) : target;
  let current = resolve(cleaned);
  const tail: string[] = [];
  while (true) {
    const parent = dirname(current);
    const leaf = basename(current);
    const normalizedLeaf = process.platform === "win32" && parent !== current ? normalizeWinSegment(leaf) : leaf;
    const probe = parent === current ? current : join(parent, normalizedLeaf);
    if (existsSync(probe)) {
      current = probe;
      break;
    }
    if (parent === current) break;
    tail.unshift(normalizedLeaf);
    current = parent;
  }
  let resolvedBase = current;
  if (existsSync(current)) {
    try {
      resolvedBase = realpathSync.native(current);
    } catch {
      resolvedBase = current;
    }
  }
  const combined = tail.length ? join(resolvedBase, ...tail) : resolvedBase;
  return process.platform === "win32" ? stripWinExtendedPrefix(combined).toLowerCase() : combined;
}

/** Whether two paths lead to one file: the same path under another spelling, a symbolic link or a hard link. */
function isSameFile(a: string, b: string): boolean {
  if (canonicalPath(a) === canonicalPath(b)) return true;
  if (!existsSync(a) || !existsSync(b)) return false;
  const [x, y] = [statSync(a, { bigint: true }), statSync(b, { bigint: true })];
  return x.ino !== 0n && x.ino === y.ino && x.dev === y.dev;
}

function isSameOrInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function isStoreInternalPath(storeDir: string, targetPath: string): boolean {
  const target = canonicalPath(targetPath);
  const root = canonicalPath(storeDir);
  if (target === root) return true;
  if (target === canonicalPath(join(storeDir, "manifest.json"))) return true;
  if (target === canonicalPath(join(storeDir, ".lock"))) return true;
  const recordsCanonical = canonicalPath(join(storeDir, "records"));
  if (isSameOrInside(recordsCanonical, target)) return true;
  const rel = relative(root, target);
  return rel === "manifest.json" || rel === ".lock" || rel === "records" || rel.startsWith(`records${sep}`);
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
        dir: { type: "string" },
        "max-calls": { type: "string" },
        "retry-errors": { type: "boolean", default: false },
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

  let config: VisibilityConfig, runs: number, concurrency: number;
  let timeoutMs: number | undefined, maxCalls: number | undefined, dir: string | undefined;
  let baseline: VisibilityReport | undefined;
  const models: Partial<Record<EngineId, string>> = {};
  let engines: EngineId[];
  try {
    if (positionals.length !== 1) throw new Error("Pass exactly one config file. Start from: geocheck visibility --init > visibility.json");
    config = readVisibilityConfig(readJson(positionals[0], "Config file"));
    if (!["text", "md", "json"].includes(v.format!)) throw new Error(`--format must be text, md or json, got "${v.format}"`);
    runs = positiveInt("runs", v.runs, 1);
    timeoutMs = v.timeout === undefined ? undefined : positiveInt("timeout", v.timeout, 0);
    maxCalls = v["max-calls"] === undefined ? undefined : positiveInt("max-calls", v["max-calls"], 0);
    if (v.dir !== undefined) {
      if (!v.dir.trim()) throw new Error("--dir must be a non-empty directory path.");
      dir = v.dir.trim();
    }
    if (v["retry-errors"] && !dir) throw new Error("--retry-errors requires --dir <path>.");
    if (dir && v.output && isStoreInternalPath(dir, v.output)) {
      throw new Error(`--output cannot overwrite visibility store internals (${v.output}). Choose a path outside manifest.json, .lock and records/.`);
    }
    for (const pair of v.model ?? []) {
      const [engine, id] = pair.split("=");
      if (!ENGINE_IDS.includes(engine as EngineId) || !id) throw new Error(`--model must look like openai=<model id>, got "${pair}"`);
      models[engine as EngineId] = id;
    }
    if (v.engines) {
      engines = parseEngines(v.engines);
      const missing = engines.filter((e) => !engineReady(e));
      if (missing.length && !v["dry-run"]) throw new Error(missing.map((e) => `${e}: ${engineMissing(e)}.`).join(" "));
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
    const panelHash = computePanelHash(config);
    const domainList = [config.domain, ...(config.domains ?? [])].join(", ");
    const panelLine = `Panel hash: ${panelHash.slice(0, 12)}${config.panelVersion ? ` (version ${config.panelVersion})` : ""}${config.language ? `, language ${config.language}` : ""}`;
    const lines = [
      `Plan for ${config.brand} (${domainList})`,
      panelLine,
      ...engines.map((e) => {
        const loc = resolveLocationMode(e, config.location);
        return `  ${ENGINES[e].label.padEnd(40)} model ${modelFor(e)}  [location: ${loc.mode}]${engineReady(e) ? "" : `  (${engineMissing(e)})`}`;
      }),
      `${config.prompts.length} questions x ${engines.length} engines x ${runs} runs = ${plannedCalls(config, engines.length, runs)} calls.`,
      ...(dir ? [`Store directory: ${dir}${v["retry-errors"] ? " (retrying error/pending slots)" : ""}`] : []),
      ...(maxCalls !== undefined ? [`Call cap: at most ${maxCalls} provider call(s) in this invocation.`] : []),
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
      dir,
      maxCalls,
      retryErrors: Boolean(v["retry-errors"]),
      version,
      onProgress: interactive ? (done, total, r) => process.stderr.write(`\x1b[2K\r  ${done}/${total} ${r.engine}: ${r.prompt.slice(0, 60)}`) : undefined,
    });
  } catch (e) {
    if (interactive) process.stderr.write("\x1b[2K\r");
    if (e instanceof NothingMeasuredError) { process.stderr.write(`${e.message}\n`); return EXIT.nothing; }
    if (e instanceof VisibilityStoreError) { return usage(e.message, "visibility"); }
    throw e;
  }
  if (interactive) process.stderr.write("\x1b[2K\r");
  if (baseline) {
    try { report.comparison = compareVisibility(baseline, report); } catch (e) { return usage((e as Error).message, "visibility"); }
  }
  const text = v.format === "json" ? JSON.stringify(report, null, 2) : v.format === "md" ? formatVisibilityMarkdown(report) : formatVisibilityText(report);
  const o = report.summary.overall;
  const describeMetrics = (metrics: typeof o) =>
    `mentioned in ${Math.round((metrics.mentionRate?.value ?? 0) * 100)}% of ${metrics.answers} answers, cited in ${Math.round((metrics.citationRate?.value ?? 0) * 100)}%.`;
  const summary = report.summary.mixedChannels
    ? `${report.brand}: ` + (["api", "cli"] as const).flatMap((channel) => {
      const metrics = report.summary.byChannel?.[channel]?.metrics;
      if (!metrics) return [];
      return [`${CHANNEL_LABEL[channel]}: ${metrics.answers ? describeMetrics(metrics) : "no measured answers."}`];
    }).join(" ")
    : `${report.brand}: ${describeMetrics(o)}`;
  emit(text, v.output, summary);
  return EXIT.ok;
}

export const LABEL_HELP = `geocheck label <report.json> [options]
Read the answers saved in a visibility report and say who each one really
names. geocheck eval then measures how often the text matching is right.

The answers come in a fixed shuffled order and the verdict of the matching is
not shown, so your labels stay independent. A partial set is a fair sample
too, unless you skip answers because they are hard. Every label is saved at
once: stop with q or Ctrl+C, run the same command to go on. No AI engine is
called.

Options
  --labels <file>           Labels file to create or continue
                            (default: <report>.labels.json)
  --limit <n>               Show at most n answers this time
  --engines <list>          Only the answers of these engines
  --template                Ask nothing: write every unlabelled answer to the
                            labels file, to fill in with an editor
`;

/** A report saved by the CLI, or a measurement from the dashboard's history folder, which wraps one. */
function readReportFile(path: string): VisibilityReport {
  const raw = readJson(path, "Report") as { report?: unknown } | null;
  return readVisibilityReport(raw && typeof raw === "object" && raw.report ? raw.report : raw);
}

const LOCK_WAIT_MS = 5_000;

/** The labels file cannot be written now. What was saved before is untouched. */
class LabelsSaveError extends Error {}

const labelsPathFor = (reportPath: string) => `${reportPath.replace(/\.json$/i, "")}.labels.json`;

/** The labels on disk now, or an empty set for this report. Throws when they belong to something else. */
function loadLabels(path: string, report: VisibilityReport): VisibilityLabels {
  if (!existsSync(path)) return createLabels(report);
  const labels = readLabels(readJson(path, "Labels file"));
  assertSameSubject(report, labels);
  return labels;
}

/**
 * The real file behind a path, which may not exist yet. label and eval open every file through this
 * one: a relative symbolic link starts from the real folder it is in, while Windows starts from the
 * path as typed and, through a linked folder, opens another file or none. Folders are resolved by the
 * system, because "linked/.." is the parent of the real folder on POSIX and of the link on Windows.
 */
function realFile(path: string): string {
  const onlyFolder = process.platform === "win32" ? /(^|[\\/])\.{0,2}$/ : /(^|\/)\.{0,2}$/;
  let file = path;
  for (let hops = 0; hops <= 40; hops++) {
    // A missing folder, or a path that can only be a folder: left as it is, for the system to refuse.
    if (!existsSync(dirname(file)) || onlyFolder.test(file)) return file;
    file = join(realpathSync.native(dirname(file)), basename(file));
    let next: string;
    try { next = readlinkSync(file); } catch { return file; }
    file = process.platform === "win32" ? resolve(dirname(file), next) : isAbsolute(next) ? next : `${dirname(file)}/${next}`;
  }
  throw new Error(`Too many symbolic links: ${path}`);
}

/**
 * Applies a change to the labels on disk and replaces the file in one step, through a new file of
 * its own. Another session or an editor may have added labels since this one started, so they are
 * read again under a lock held only for this moment. `path` comes from `realFile`.
 */
function updateLabels(path: string, report: VisibilityReport, change: (labels: VisibilityLabels) => VisibilityLabels): VisibilityLabels {
  const lock = `${path}.lock`;
  for (let waited = 0; ; waited += 20) {
    try { writeFileSync(lock, String(process.pid), { flag: "wx" }); break; } catch (e) {
      // Windows answers EPERM while the other session is removing its lock.
      if (!["EEXIST", "EPERM"].includes((e as NodeJS.ErrnoException).code ?? "") || waited >= LOCK_WAIT_MS) {
        throw new LabelsSaveError(`Could not save ${path}: ${existsSync(lock) ? `${lock} exists. If no other geocheck label is running, delete it.` : (e as Error).message}`);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    const labels = change(loadLabels(path, report));
    writeFileSync(temporary, JSON.stringify(labels, null, 2) + "\n", { flag: "wx" });
    renameSync(temporary, path);
    return labels;
  } catch (e) {
    throw new LabelsSaveError(`Could not save ${path}: ${(e as Error).message}`);
  } finally {
    rmSync(temporary, { force: true });
    rmSync(lock, { force: true });
  }
}

/** Lines typed or piped on stdin, one per question. Ctrl+C, Ctrl+D and the end of a pipe close it. */
function lineReader(): { ask: LabelIO["ask"]; close(): void } {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const lines: string[] = [];
  let closed = false;
  let waiting: ((line: string | null) => void) | undefined;
  const settle = (line: string | null) => { const resolveLine = waiting; waiting = undefined; resolveLine?.(line); };
  rl.on("line", (line) => { if (waiting) settle(line); else lines.push(line); });
  rl.on("close", () => { closed = true; settle(null); });
  return {
    ask: (question) => new Promise((resolveLine) => {
      if (lines.length) { process.stdout.write(`${question}\n`); resolveLine(lines.shift()!); return; }
      if (closed) { resolveLine(null); return; }
      waiting = resolveLine;
      rl.setPrompt(question);
      rl.prompt();
    }),
    close: () => rl.close(),
  };
}

export async function labelCommand(argv: string[]): Promise<number> {
  let v, positionals: string[];
  let report: VisibilityReport, labels: VisibilityLabels, path: string;
  let engines: EngineId[] | undefined, limit: number | undefined;
  try {
    ({ values: v, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        labels: { type: "string" },
        limit: { type: "string" },
        engines: { type: "string" },
        template: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    }));
    if (v.help) { process.stdout.write(LABEL_HELP); return EXIT.ok; }
    if (positionals.length !== 1) throw new Error("Pass exactly one visibility report saved with --format json.");
    if (v.template && v.limit !== undefined) throw new Error("--limit does not apply to --template.");
    report = readReportFile(realFile(positionals[0]));
    engines = v.engines === undefined ? undefined : parseEngines(v.engines);
    limit = v.limit === undefined ? undefined : positiveInt("limit", v.limit, 0);
    path = realFile(v.labels ?? labelsPathFor(positionals[0]));
    const folder = dirname(path);
    if (!existsSync(folder)) throw new Error(`The folder of the labels file does not exist: ${resolve(folder)}`);
    labels = loadLabels(path, report);
  } catch (e) {
    return usage((e as Error).message, "label");
  }
  if (!labelQueue(report, engines).length) {
    process.stderr.write("This report has no saved answers to label.\n");
    return EXIT.nothing;
  }
  const next = `geocheck eval ${positionals[0]}${v.labels ? ` --labels ${v.labels}` : ""}`;
  if (v.template) {
    let before = 0;
    let filled: VisibilityLabels;
    try {
      filled = updateLabels(path, report, (current) => { before = current.labels.length; return labelTemplate(report, current, engines); });
    } catch (e) {
      if (e instanceof LabelsSaveError) return usage(e.message, "label");
      throw e;
    }
    process.stdout.write(`${filled.labels.length - before} answers added to ${path}\nSet "mentioned" to true, false or "unsure", and each competitor to true or false. Then run: ${next}\n`);
    return EXIT.ok;
  }
  process.stdout.write(`Say who each answer names. Count any way of naming the business, misspelled or by its site too. Do not count the same word used for something else.\nLabels are saved in ${path}\n`);
  const reader = lineReader();
  try {
    const { added, remaining } = await labelAnswers(report, labels, {
      ask: reader.ask, write: (text) => process.stdout.write(text),
      save: (label) => { updateLabels(path, report, (current) => mergeLabels(current, [label])); },
    }, { engines, limit });
    process.stdout.write(`\n${added} answers labelled, ${remaining} left.${added ? ` See the result with: ${next}` : ""}\n`);
  } catch (e) {
    if (e instanceof LabelsSaveError) return usage(`\n${e.message}`, "label");
    throw e;
  } finally {
    reader.close();
  }
  return EXIT.ok;
}

export const EVAL_HELP = `geocheck eval <report.json> [options]
Compare the matching of a visibility report with the labels you gave with
geocheck label: precision, recall and every answer where they differ.
No AI engine is called.

Options
  --labels <file>           Labels file (default: <report>.labels.json)
  --config <file>           Match the saved answers again with this visibility
                            config, to try other names and aliases for free
  --format <text|md|json>   Output format (default: text)
  -o, --output <file>       Write the result to a file

Exit codes: 0 done, 2 no labelled answer to compare, 3 wrong usage.
`;

export async function evalCommand(argv: string[], version: string): Promise<number> {
  try {
    const { values: v, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        labels: { type: "string" },
        config: { type: "string" },
        format: { type: "string", default: "text" },
        output: { type: "string", short: "o" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
    if (v.help) { process.stdout.write(EVAL_HELP); return EXIT.ok; }
    if (positionals.length !== 1) throw new Error("Pass exactly one visibility report saved with --format json.");
    if (!["text", "md", "json"].includes(v.format!)) throw new Error(`--format must be text, md or json, got "${v.format}"`);
    const path = realFile(v.labels ?? labelsPathFor(positionals[0]));
    const inputs = [positionals[0], path, ...(v.config ? [v.config] : [])].map(realFile);
    const output = v.output === undefined ? undefined : realFile(v.output);
    if (output && inputs.some((p) => isSameFile(p, output))) throw new Error(`--output would overwrite ${v.output}, which this command reads.`);
    const report = readReportFile(realFile(positionals[0]));
    if (!existsSync(path)) throw new Error(`Labels file not found: ${path}. Create it with: geocheck label ${positionals[0]}`);
    const labels = readLabels(readJson(path, "Labels file"));
    const config = v.config === undefined ? undefined : readVisibilityConfig(readJson(realFile(v.config), "Config file"));
    const result = evaluateLabels(report, labels, { config, version });
    if (!result.channels.length) {
      process.stderr.write(`No labelled answer to compare: ${result.counts.unsure} unsure, ${result.counts.unmatched} for answers that are not in this report.\n`);
      return EXIT.nothing;
    }
    const text = v.format === "json" ? JSON.stringify(result, null, 2) : v.format === "md" ? formatEvaluationMarkdown(result) : formatEvaluationText(result);
    emit(text, output, `${oneLine(result.brand)}: ${result.counts.labeled} labelled answers, ${result.disagreements.length} differences with the matching.`);
    return EXIT.ok;
  } catch (e) {
    return usage((e as Error).message, "eval");
  }
}

export const LOGS_HELP = `geocheck logs <file...> [options]
Read server access logs and count AI crawlers, live-answer fetches and visits
from AI assistants. Reads the combined log format and JSON lines (Cloudflare,
Vercel, Netlify log drains, nginx JSON...). Files may be .gz; "-" reads stdin.

Options
  --verify-ips              Check each crawler's IP address against the ranges its
                            operator publishes (downloads the lists; nothing from
                            your log is sent)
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
        "verify-ips": { type: "boolean", default: false },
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
  const report = await analyzeLogFiles(positionals, process.stdin, v["verify-ips"] ? { ipRanges: await loadIpRanges() } : {});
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
