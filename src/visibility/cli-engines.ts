import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, extname, isAbsolute, join } from "node:path";
import { EngineError } from "./errors.js";
import type { EngineAnswer, Source } from "./types.js";

/**
 * Engines that run a locally installed, signed-in agent CLI (Codex, Claude
 * Code) instead of a paid API: the answers count against the person's
 * ChatGPT or Claude subscription limits, with no per-call billing. Each call
 * runs in a fresh empty folder with a minimal allowlisted environment, no
 * shell tool, and the question on stdin so no shell ever sees it.
 */

export interface CliRun {
  stdout: string;
  stderr: string;
  code: number | null;
  timedOut: boolean;
}

export interface CliCall {
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
}

/** Runs a command with `input` on stdin. Replaceable for tests. */
export type SpawnCli = (command: string, args: string[], input: string, call: CliCall) => Promise<CliRun>;

export interface CliAskOptions {
  prompt: string;
  /** "default" leaves the choice to the CLI's own configuration. */
  model: string;
  timeoutMs?: number;
  spawnCli?: SpawnCli;
}

const CLI_TIMEOUT_MS = 300_000;
const CLI_VERSION_TIMEOUT_MS = 5_000;

/** Full path of a command on PATH (with PATHEXT on Windows), or null. */
export function findCommand(name: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (isAbsolute(name)) return existsSync(name) ? name : null;
  const dirs = (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? ["", ...(env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean)] : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, name + ext);
      try {
        if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
      } catch { /* unreadable entry on PATH */ }
    }
  }
  return null;
}

function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {});
  else try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
}

export const defaultSpawn: SpawnCli = (command, args, input, call) => new Promise((resolve, reject) => {
  const path = findCommand(command, call.env);
  if (!path) return reject(new EngineError(`the ${command} CLI is not installed or not on PATH`, false));
  // npm installs Windows shims as .cmd, which only a shell can start. The
  // arguments are fixed flags and a validated model id; the question goes on stdin.
  const shell = process.platform === "win32" && /^\.(cmd|bat)$/i.test(extname(path));
  const child = spawn(shell ? `"${path}"` : path, args, { cwd: call.cwd, env: call.env, shell, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "", stderr = "", timedOut = false;
  const timer = setTimeout(() => { timedOut = true; killTree(child.pid); }, call.timeoutMs);
  child.stdout.setEncoding("utf8").on("data", (d: string) => { stdout += d; });
  child.stderr.setEncoding("utf8").on("data", (d: string) => { stderr += d; });
  child.on("error", (e) => { clearTimeout(timer); reject(new EngineError(`could not start ${command}: ${e.message}`, false)); });
  child.on("close", (code) => { clearTimeout(timer); resolve({ stdout, stderr, code, timedOut }); });
  child.stdin.on("error", () => { /* the CLI exited before reading stdin */ });
  child.stdin.end(input);
});

type Json = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

function jsonLines(stdout: string): Json[] {
  const out: Json[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim().startsWith("{")) continue;
    try { out.push(JSON.parse(line) as Json); } catch { /* progress noise */ }
  }
  return out;
}

function dedupe(sources: Source[]): Source[] {
  const seen = new Set<string>();
  return sources.filter((s) => s.url && !seen.has(s.url) && seen.add(s.url));
}

const source = (url: string, title?: string): Source => (title && title.trim() ? { url, title: title.trim() } : { url });

/** Links an answer cites: Markdown links first (they carry a title), then bare URLs. */
export function extractLinks(text: string): Source[] {
  const out: Source[] = [];
  for (const m of text.matchAll(/\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g)) out.push(source(m[2], m[1]));
  for (const m of text.matchAll(/https?:\/\/[^\s<>()[\]"'`]+/g)) out.push(source(m[0].replace(/[.,;:!?*_]+$/, "")));
  return dedupe(out);
}

/**
 * Specific CLI subscription/rate-limit messages (deliberately avoids matching bare "429"
 * or "quota", which can appear in unrelated web-fetch errors after work has started).
 */
const CLI_LIMIT = /\b(?:hit|reached|exceeded)\b.*\b(?:usage|rate)\s*limit\b|\b(?:usage|rate)\s*limit\s+(?:reached|exceeded)\b|\byou(?:'ve| have)\s+hit\s+your\s+usage\s+limit\b|\btoo many requests\b/i;

const SECRET_PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z0-9 ]+ PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+ PRIVATE KEY-----/g, "[REDACTED]"],
  [/\b(?:sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}|pplx-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g, "[REDACTED]"],
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{24,}/gi, "$1[REDACTED]"],
];

/** Scrub common credential patterns before an agent answer is stored or exported. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

/** Scrub credential patterns from source URLs and titles; drop URLs invalidated by redaction. */
function sanitizeSources(sources: Source[]): Source[] {
  const out: Source[] = [];
  for (const item of sources) {
    const cleanUrl = redactSecrets(item.url).trim();
    if (!cleanUrl || cleanUrl.includes("[REDACTED]")) continue;
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
    } catch {
      continue;
    }
    const cleanTitle = item.title !== undefined ? redactSecrets(item.title).trim() : undefined;
    out.push(cleanTitle ? { url: cleanUrl, title: cleanTitle } : { url: cleanUrl });
  }
  return dedupe(out);
}

function sanitizeModel(model: string | undefined): string | undefined {
  if (!model) return undefined;
  const cleaned = redactSecrets(model).trim();
  if (!cleaned || cleaned.includes("[REDACTED]")) return undefined;
  return cleaned;
}

function failure(
  what: string,
  run: CliRun,
  detail: string | undefined,
  timeoutMs: number,
  options: { structuredRateLimit?: boolean; hadWork?: boolean } = {},
): EngineError {
  const hadWork = options.hadWork ?? false;
  if (run.timedOut) return new EngineError(`${what} timed out after ${Math.round(timeoutMs / 1000)}s`, true, { partialBilling: hadWork });
  const text = redactSecrets(detail || run.stderr.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" ") || `exit code ${run.code}`).slice(0, 300);
  const limitSignal = Boolean(options.structuredRateLimit) || CLI_LIMIT.test(text);
  // A subscription limit lasts hours: retrying in a few seconds would only fail again.
  // Only classify as clean `rate_limit` when no prior agent work started in this turn.
  if (limitSignal) {
    return new EngineError(`${what} hit the subscription usage limit: ${text}`, false, {
      code: hadWork ? "error" : "rate_limit",
      partialBilling: hadWork,
    });
  }
  return new EngineError(`${what} gave no answer: ${text}`, run.code !== 0, { partialBilling: hadWork });
}

export interface ParsedCliOutput {
  text: string;
  citations: Source[];
  sources: Source[];
  completed: boolean;
  hadWork: boolean;
  rateLimited: boolean;
  model?: string;
  error?: string;
}

/** `codex exec --json` events: the last agent message is the answer, web_search items hold the pages read. */
export function parseCodexEvents(stdout: string): ParsedCliOutput {
  let text = "";
  let completed = false;
  let hadWork = false;
  let rateLimited = false;
  let model: string | undefined;
  let error: string | undefined;
  const sources: Source[] = [];
  for (const event of jsonLines(stdout)) {
    const item = (event.item ?? {}) as Json;
    const turn = (event.turn ?? {}) as Json;
    model = str(event.model) ?? str(turn.model) ?? str(item.model) ?? model;
    if (event.type === "item.started" && str(item.type)) hadWork = true;
    if (event.type === "item.completed" && str(item.type)) hadWork = true;
    if (event.type === "item.completed" && item.type === "agent_message") {
      const msg = str(item.text);
      if (msg) text = msg;
    }
    if (event.type === "item.completed" && item.type === "web_search") {
      for (const r of arr(item.results)) if (str(r.url)) sources.push(source(r.url as string, str(r.title)));
    }
    if (event.type === "turn.completed") completed = true;
    if (event.type === "error") {
      const msg = str(event.message);
      error = msg ?? error;
      if (msg && CLI_LIMIT.test(msg)) rateLimited = true;
    }
    if (event.type === "turn.failed") {
      const errObj = event.error as Json | undefined;
      const msg = str(errObj?.message);
      error = msg ?? error ?? "turn failed";
      if (str(errObj?.code) === "rate_limit_exceeded" || (msg && CLI_LIMIT.test(msg))) rateLimited = true;
    }
  }
  text = text.trim();
  return {
    text,
    citations: extractLinks(text),
    sources: dedupe(sources),
    completed,
    hadWork,
    rateLimited,
    ...(model ? { model } : {}),
    ...(error ? { error } : {}),
  };
}

/** Pages a Claude Code WebSearch result lists: a "Links: [...]" JSON line, or any URL as a fallback. */
function searchResultLinks(content: unknown): Source[] {
  const text = typeof content === "string" ? content : arr(content).map((c) => str(c.text) ?? "").join("\n");
  const m = /Links:\s*(\[.*\])\s*$/m.exec(text);
  if (m) {
    try { return arr(JSON.parse(m[1])).filter((l) => str(l.url)).map((l) => source(l.url as string, str(l.title))); } catch { /* fall back */ }
  }
  return extractLinks(text);
}

/** `claude -p --output-format stream-json` events: the result event is the answer, tool results hold the pages read. */
export function parseClaudeStream(stdout: string): ParsedCliOutput {
  let text = "";
  let completed = false;
  let hadWork = false;
  let rateLimited = false;
  let model: string | undefined;
  let error: string | undefined;
  const sources: Source[] = [];
  const tools = new Map<string, string>();
  for (const event of jsonLines(stdout)) {
    if (event.type === "system" && event.subtype === "init") model = str(event.model) ?? model;
    const content = arr((event.message as Json | undefined)?.content);
    if (event.type === "assistant") {
      for (const block of content) {
        if (str(block.type)) hadWork = true;
        if (block.type !== "tool_use") continue;
        tools.set(str(block.id) ?? "", str(block.name) ?? "");
        const url = str((block.input as Json | undefined)?.url);
        if (block.name === "WebFetch" && url) sources.push(source(url));
      }
    }
    if (event.type === "user") {
      for (const block of content) {
        if (block.type === "tool_result" && tools.get(str(block.tool_use_id) ?? "") === "WebSearch") sources.push(...searchResultLinks(block.content));
      }
    }
    if (event.type === "rate_limit_event" && (event.rate_limit_info as Json | undefined)?.status === "rejected") {
      rateLimited = true;
      error = "usage limit reached";
    }
    if (event.type === "result") {
      if (event.is_error || event.subtype !== "success") {
        const msg = str(event.result) || arr(event.errors).map(String).join("; ") || String(event.subtype);
        error = msg;
        if (CLI_LIMIT.test(msg)) rateLimited = true;
      } else {
        completed = true;
        text = str(event.result) ?? "";
      }
    }
  }
  text = text.trim();
  return {
    text,
    citations: extractLinks(text),
    sources: dedupe(sources),
    completed,
    hadWork,
    rateLimited,
    ...(model ? { model } : {}),
    ...(error && !completed ? { error } : {}),
  };
}

function modelArgs(flag: string, model: string): string[] {
  if (!model || model === "default") return [];
  if (!/^[\w.:/@-]+$/.test(model)) throw new EngineError(`"${model}" is not a model id`, false);
  return [flag, model];
}

const BASE_ENV_ALLOWLIST = new Set([
  "path", "pathext", "home", "user", "username", "logname",
  "userprofile", "homedrive", "homepath", "appdata", "localappdata", "programdata",
  "systemroot", "comspec", "windir", "os",
  "tmpdir", "temp", "tmp",
  "xdg_config_home", "xdg_data_home", "xdg_cache_home", "xdg_state_home", "xdg_runtime_dir",
  "lang", "lc_all", "lc_ctype", "term", "no_color",
  "ssl_cert_file", "ssl_cert_dir", "node_extra_ca_certs",
  "http_proxy", "https_proxy", "no_proxy",
]);

/** Minimal allowlisted environment so provider API keys, GitHub tokens and other host secrets never reach the CLI. */
export function childEnv(extraAllow: string[] = [], sourceEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const allow = new Set([...BASE_ENV_ALLOWLIST, ...extraAllow.map((k) => k.toLowerCase())]);
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value !== undefined && allow.has(key.toLowerCase())) out[key] = value;
  }
  return out;
}

async function inEmptyFolder<T>(work: (cwd: string) => Promise<T>): Promise<T> {
  const cwd = await mkdtemp(join(tmpdir(), "geocheck-ask-"));
  try {
    return await work(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

function reportedModel(actual: string | undefined, requested: string): string {
  if (actual) return actual;
  return requested && requested !== "default" ? requested : "default (unreported)";
}

/** Probe a local CLI version string (`codex --version` or `claude --version`) without counting toward call budgets. */
export async function detectCliVersion(
  engine: "codex" | "claude-code",
  spawnCli: SpawnCli = defaultSpawn,
): Promise<string | undefined> {
  const command = engine === "codex" ? "codex" : "claude";
  const extraAllow = engine === "codex" ? ["CODEX_HOME"] : ["CLAUDE_CONFIG_DIR"];
  try {
    const run = await spawnCli(command, ["--version"], "", {
      cwd: tmpdir(),
      env: childEnv(extraAllow),
      timeoutMs: CLI_VERSION_TIMEOUT_MS,
    });
    if (run.timedOut || run.code !== 0) return undefined;
    const raw = (run.stdout || run.stderr).split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    return raw ? redactSecrets(raw).slice(0, 120) : undefined;
  } catch {
    return undefined;
  }
}

export async function askCodex(o: CliAskOptions): Promise<EngineAnswer> {
  const args = [
    "exec", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--json",
    "-s", "read-only", "--disable", "shell_tool", "-c", "shell_environment_policy.inherit=none",
    "-c", "web_search=live", "-c", "approval_policy=never",
    ...modelArgs("-m", o.model), "-",
  ];
  const timeoutMs = o.timeoutMs ?? CLI_TIMEOUT_MS;
  const run = await inEmptyFolder((cwd) => (o.spawnCli ?? defaultSpawn)("codex", args, o.prompt, { cwd, timeoutMs, env: childEnv(["CODEX_HOME"]) }));
  const parsed = parseCodexEvents(run.stdout);
  if (run.timedOut || run.code !== 0 || parsed.error || !parsed.completed || !parsed.text) {
    throw failure(
      "codex",
      run,
      parsed.error ?? (!parsed.completed && run.code === 0 ? "exited before completing the turn" : undefined),
      timeoutMs,
      { structuredRateLimit: parsed.rateLimited, hadWork: parsed.hadWork },
    );
  }
  const text = redactSecrets(parsed.text);
  const actualModel = sanitizeModel(parsed.model);
  return {
    text,
    citations: sanitizeSources(parsed.citations),
    sources: sanitizeSources(parsed.sources),
    model: reportedModel(actualModel, o.model),
    ...(actualModel ? { actualModel } : {}),
    httpCalls: 1,
  };
}

export async function askClaudeCode(o: CliAskOptions): Promise<EngineAnswer> {
  const args = [
    "-p", "--output-format", "stream-json", "--verbose", "--safe-mode",
    "--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch", "--permission-mode", "dontAsk",
    "--no-session-persistence", "--strict-mcp-config",
    ...modelArgs("--model", o.model),
  ];
  const timeoutMs = o.timeoutMs ?? CLI_TIMEOUT_MS;
  const run = await inEmptyFolder((cwd) => (o.spawnCli ?? defaultSpawn)("claude", args, o.prompt, { cwd, timeoutMs, env: childEnv(["CLAUDE_CONFIG_DIR"]) }));
  const parsed = parseClaudeStream(run.stdout);
  if (run.timedOut || run.code !== 0 || parsed.error || !parsed.completed || !parsed.text) {
    throw failure(
      "claude",
      run,
      parsed.error ?? (!parsed.completed && run.code === 0 ? "exited without a final success result" : undefined),
      timeoutMs,
      { structuredRateLimit: parsed.rateLimited, hadWork: parsed.hadWork },
    );
  }
  const text = redactSecrets(parsed.text);
  const actualModel = sanitizeModel(parsed.model);
  return {
    text,
    citations: sanitizeSources(parsed.citations),
    sources: sanitizeSources(parsed.sources),
    model: reportedModel(actualModel, o.model),
    ...(actualModel ? { actualModel } : {}),
    httpCalls: 1,
  };
}
