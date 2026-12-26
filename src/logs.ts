import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import type { Readable } from "node:stream";
import { AI_AGENTS, classifyReferrer, classifyUserAgent, type AgentKind } from "./ai-agents.js";
import type { IpList, IpRanges, IpVerdict } from "./ip-ranges.js";

/** One request, whatever the log format was. */
export interface LogEntry {
  /** ISO date (YYYY-MM-DD) when the line had a readable time. */
  day: string | null;
  path: string;
  status: number | null;
  userAgent: string;
  referer: string | null;
  /** The visitor's address as logged; it can be a proxy, a host name or a masked address. */
  ip?: string | null;
}

/** How many of an agent's requests came from its operator's published IP ranges. */
export interface IpCheck extends Record<IpVerdict, number> {
  /** `none`: no published list is known. `unavailable`: it could not be read. Both leave every request unverified. */
  list: IpList["status"] | "none";
}

export interface AgentStats {
  name: string;
  operator: string;
  kind: AgentKind;
  hits: number;
  /** Requests answered 401, 403 or 429: the agent was turned away by the server, whatever robots.txt says. */
  refused: number;
  errors: number;
  firstDay: string | null;
  lastDay: string | null;
  topPaths: { path: string; hits: number }[];
  /** Only when the addresses were checked. */
  ipCheck?: IpCheck;
}

export interface ReferralStats {
  source: string;
  visits: number;
  topLandingPages: { path: string; visits: number }[];
}

export interface LogReport {
  files: string[];
  lines: number;
  /** Lines that matched neither the combined log format nor JSON with a user agent. */
  unparsed: number;
  firstDay: string | null;
  lastDay: string | null;
  agents: AgentStats[];
  byKind: Record<AgentKind, number>;
  /** Pages fetched by user-triggered agents: each hit is a live answer that read the page. */
  liveAnswerPages: { path: string; hits: number; agents: string[]; /** Hits outside the published ranges, when checked. */ outside?: number }[];
  referrals: ReferralStats[];
  /** Daily hits per kind, for trends. */
  daily: { day: string; search: number; user: number; training: number; referrals: number }[];
  notes: string[];
  /** The published IP lists used, when the addresses were checked. */
  ipLists?: IpList[];
}

export interface LogOptions {
  /** From `loadIpRanges()`: check each AI agent's address against its operator's ranges. */
  ipRanges?: IpRanges;
}

const COMBINED = /^(\S+) \S+ \S+ \[([^\]]+)\] "([A-Z]+) (\S+)[^"]*" (\d{3}) \S+(?: "([^"]*)" "([^"]*)")?/;
const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

const UA_KEYS = ["user_agent", "userAgent", "http_user_agent", "ua", "ClientRequestUserAgent", "request.userAgent", "request.user_agent", "request.headers.user-agent", "headers.user-agent", "proxy.userAgent", "httpRequest.userAgent"];
const PATH_KEYS = ["path", "request_uri", "uri", "url", "ClientRequestPath", "ClientRequestURI", "request.path", "request.url", "request.uri", "proxy.path", "httpRequest.requestUrl"];
const STATUS_KEYS = ["status", "status_code", "statusCode", "EdgeResponseStatus", "OriginResponseStatus", "response.status", "response.statusCode", "proxy.statusCode", "httpRequest.status"];
const REFERER_KEYS = ["referer", "referrer", "http_referer", "ClientRequestReferer", "request.referer", "request.headers.referer", "headers.referer", "proxy.referer", "httpRequest.referer"];
const IP_KEYS = ["ClientIP", "client_ip", "clientIp", "clientIP", "remote_addr", "remote_ip", "remoteAddress", "ip", "request.client_ip", "request.remote_ip", "request.ip", "proxy.clientIp", "httpRequest.remoteIp"];
const TIME_KEYS = ["timestamp", "time", "ts", "@timestamp", "date", "EdgeStartTimestamp", "timestampInMs", "request_time"];

function pick(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    let value: unknown = obj[key];
    if (value === undefined && key.includes(".")) {
      value = key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
    }
    if (Array.isArray(value)) value = value[0];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function clfDay(raw: string): string | null {
  const m = /^(\d{2})\/([A-Za-z]{3})\/(\d{4})/.exec(raw);
  return m && MONTHS[m[2].toLowerCase()] ? `${m[3]}-${MONTHS[m[2].toLowerCase()]}-${m[1]}` : null;
}

function anyDay(value: unknown): string | null {
  if (typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value))) {
    const n = Number(value);
    // Seconds, milliseconds or nanoseconds since the epoch.
    const ms = n > 1e17 ? n / 1e6 : n > 1e12 ? n : n * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  if (typeof value !== "string") return null;
  const clf = clfDay(value);
  if (clf) return clf;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function toPath(raw: string): string {
  if (/^https?:\/\//i.test(raw)) {
    try { const u = new URL(raw); return u.pathname + u.search; } catch { return raw; }
  }
  return raw.startsWith("/") ? raw : `/${raw}`;
}

/** Parse one line of a combined/common log or a JSON log (Cloudflare, Vercel, Netlify drains, nginx JSON...). */
export function parseLogLine(line: string): LogEntry | null {
  const text = line.trim();
  if (!text) return null;
  if (text.startsWith("{")) {
    let obj: Record<string, unknown>;
    try { obj = JSON.parse(text) as Record<string, unknown>; } catch { return null; }
    const ua = pick(obj, UA_KEYS);
    const path = pick(obj, PATH_KEYS);
    if (typeof ua !== "string" || (typeof path !== "string" && typeof path !== "number")) return null;
    const status = Number(pick(obj, STATUS_KEYS));
    const referer = pick(obj, REFERER_KEYS);
    const ip = pick(obj, IP_KEYS);
    return {
      day: anyDay(pick(obj, TIME_KEYS)),
      path: toPath(String(path)),
      status: Number.isInteger(status) && status > 0 ? status : null,
      userAgent: ua,
      referer: typeof referer === "string" && referer !== "-" ? referer : null,
      ip: typeof ip === "string" && ip !== "-" ? ip : null,
    };
  }
  const m = COMBINED.exec(text);
  if (!m) return null;
  return {
    day: clfDay(m[2]),
    path: toPath(m[4]),
    status: Number(m[5]),
    userAgent: m[7] ?? "",
    referer: m[6] && m[6] !== "-" ? m[6] : null,
    ip: m[1] === "-" ? null : m[1],
  };
}

const ASSET = /\.(?:css|js|mjs|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|pdf|zip|json|xml|txt)$/i;

function isPage(path: string): boolean {
  return !ASSET.test(path.split("?")[0]);
}

function utmSource(path: string): string | null {
  const q = path.indexOf("?");
  if (q < 0) return null;
  return new URLSearchParams(path.slice(q + 1)).get("utm_source");
}

function top<T extends string>(counts: Map<T, number>, n: number): { key: T; count: number }[] {
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([key, count]) => ({ key, count }));
}

/** Streaming accumulator: add entries one at a time, then build the report. */
export function createLogAnalyzer({ ipRanges }: LogOptions = {}): { add(entry: LogEntry | null): void; finish(files?: string[]): LogReport } {
  let lines = 0, unparsed = 0;
  let firstDay: string | null = null, lastDay: string | null = null;
  const agents = new Map<string, { hits: number; refused: number; errors: number; first: string | null; last: string | null; paths: Map<string, number>; ip: Record<IpVerdict, number>; refusedOutside: number }>();
  const live = new Map<string, { hits: number; agents: Set<string>; outside: number }>();
  const referrals = new Map<string, { visits: number; pages: Map<string, number> }>();
  const daily = new Map<string, { search: number; user: number; training: number; referrals: number }>();
  const dayRow = (day: string) => {
    let row = daily.get(day);
    if (!row) daily.set(day, (row = { search: 0, user: 0, training: 0, referrals: 0 }));
    return row;
  };

  function add(entry: LogEntry | null): void {
    lines++;
    if (!entry) { unparsed++; return; }
    if (entry.day) {
      if (!firstDay || entry.day < firstDay) firstDay = entry.day;
      if (!lastDay || entry.day > lastDay) lastDay = entry.day;
    }
    const agent = classifyUserAgent(entry.userAgent);
    if (agent) {
      let s = agents.get(agent.name);
      if (!s) agents.set(agent.name, (s = { hits: 0, refused: 0, errors: 0, first: null, last: null, paths: new Map(), ip: { verified: 0, outside: 0, unverified: 0 }, refusedOutside: 0 }));
      s.hits++;
      const verdict = ipRanges?.check(agent.name, entry.ip) ?? "unverified";
      s.ip[verdict]++;
      if (entry.status === 401 || entry.status === 403 || entry.status === 429) {
        s.refused++;
        if (verdict === "outside") s.refusedOutside++;
      }
      else if (entry.status !== null && entry.status >= 500) s.errors++;
      if (entry.day) {
        if (!s.first || entry.day < s.first) s.first = entry.day;
        if (!s.last || entry.day > s.last) s.last = entry.day;
        if (agent.kind === "search" || agent.kind === "user" || agent.kind === "training") dayRow(entry.day)[agent.kind]++;
      }
      s.paths.set(entry.path, (s.paths.get(entry.path) ?? 0) + 1);
      if (agent.kind === "user" && isPage(entry.path) && (entry.status === null || entry.status < 400)) {
        let l = live.get(entry.path);
        if (!l) live.set(entry.path, (l = { hits: 0, agents: new Set(), outside: 0 }));
        l.hits++;
        if (verdict === "outside") l.outside++;
        l.agents.add(agent.name);
      }
      return;
    }
    // A person (or an unknown client) arriving from an AI assistant.
    if (!isPage(entry.path) || (entry.status !== null && entry.status >= 400)) return;
    const source = classifyReferrer(entry.referer) ?? classifyReferrer(utmSource(entry.path));
    if (!source) return;
    let r = referrals.get(source);
    if (!r) referrals.set(source, (r = { visits: 0, pages: new Map() }));
    r.visits++;
    const landing = entry.path.split("?")[0];
    r.pages.set(landing, (r.pages.get(landing) ?? 0) + 1);
    if (entry.day) dayRow(entry.day).referrals++;
  }

  function finish(files: string[] = []): LogReport {
  const agentStats: AgentStats[] = AI_AGENTS.filter((a) => agents.has(a.name)).map((a): AgentStats => {
    const s = agents.get(a.name)!;
    return { name: a.name, operator: a.operator, kind: a.kind, hits: s.hits, refused: s.refused, errors: s.errors, firstDay: s.first, lastDay: s.last,
      topPaths: top(s.paths, 10).map(({ key, count }) => ({ path: key, hits: count })),
      ...(ipRanges ? { ipCheck: { ...s.ip, list: ipRanges.lists.find((l) => l.agents.includes(a.name))?.status ?? "none" } } : {}) };
  }).sort((a, b) => b.hits - a.hits);

  const byKind: Record<AgentKind, number> = { search: 0, user: 0, training: 0, mixed: 0, classic: 0 };
  for (const a of agentStats) byKind[a.kind] += a.hits;

  const notes: string[] = [];
  if (lines && unparsed / lines > 0.5) notes.push(`${unparsed} of ${lines} lines were not recognised. geocheck reads the combined log format and JSON lines with a user agent and a path field.`);
  for (const a of agentStats) {
    if ((a.kind === "search" || a.kind === "user") && a.refused / a.hits >= 0.2) {
      const outside = agents.get(a.name)!.refusedOutside;
      notes.push(`${a.name} was refused (401/403/429) on ${a.refused} of ${a.hits} requests: a firewall, bot protection or rate limit is turning away an answer engine that robots.txt may allow.${outside ? ` ${outside} of the refused requests came from outside its published IP ranges.` : ""}`);
    }
  }
  if (lines && !byKind.user) notes.push("No user-triggered AI fetches (ChatGPT-User, Perplexity-User, Claude-User...) in this period: no live answer read a page here. Not proof of absence, since some answers use a cached index.");
  if (lines && !byKind.search) notes.push("No AI search crawler (OAI-SearchBot, PerplexityBot, Claude-SearchBot) in this period: check robots.txt and bot protection, and give it time on a new site.");
  if (ipRanges) notes.push(...ipNotes(agentStats, ipRanges.lists));
  else notes.push("User agents can be spoofed. These counts are what clients claimed to be; add --verify-ips to check their addresses against each operator's published ranges.");

  return {
    files,
    lines,
    unparsed,
    firstDay,
    lastDay,
    agents: agentStats,
    byKind,
    liveAnswerPages: [...live].sort((a, b) => b[1].hits - a[1].hits || a[0].localeCompare(b[0])).slice(0, 20)
      .map(([path, l]) => ({ path, hits: l.hits, agents: [...l.agents].sort(), ...(ipRanges ? { outside: l.outside } : {}) })),
    referrals: [...referrals].sort((a, b) => b[1].visits - a[1].visits).map(([source, r]) => ({
      source, visits: r.visits, topLandingPages: top(r.pages, 10).map(({ key, count }) => ({ path: key, visits: count })),
    })),
    daily: [...daily].sort((a, b) => a[0].localeCompare(b[0])).map(([day, row]) => ({ day, ...row })),
    notes,
    ...(ipRanges ? { ipLists: ipRanges.lists } : {}),
  };
  }

  return { add, finish };
}

/** What the address check could and could not tell. */
function ipNotes(agents: AgentStats[], lists: IpList[]): string[] {
  const notes: string[] = [];
  const names = (list: IpCheck["list"]) => agents.filter((a) => a.ipCheck?.list === list).map((a) => a.name);
  const total = (verdict: IpVerdict) => agents.reduce((n, a) => n + (a.ipCheck?.[verdict] ?? 0), 0);
  const failed = lists.filter((l) => l.status === "unavailable" && l.agents.some((name) => names("unavailable").includes(name)));
  if (failed.length) notes.push(`Not verified because the published list could not be read: ${failed.map((l) => `${l.agents.filter((name) => names("unavailable").includes(name)).join(", ")} (${l.url}: ${l.error})`).join("; ")}.`);
  if (names("none").length) notes.push(`Not verified because geocheck knows no published IP list: ${names("none").join(", ")}.`);
  const unusable = agents.filter((a) => a.ipCheck?.list === "read" && a.ipCheck.unverified).map((a) => a.name);
  if (unusable.length) notes.push(`Some requests could not be verified because the log has no usable public address for them (missing, private or masked), or the list has no ranges of that IP version: ${unusable.join(", ")}.`);
  if (total("outside")) {
    notes.push("Outside published ranges means the address is not in the operator's list as it is today. Usually someone else is using the name, but an old log can hold addresses the operator has since dropped.");
    if (!total("verified")) notes.push("No request matched any published range. If a CDN or proxy sits in front of the server, the log may hold its address instead of the visitor's: log the real client address before drawing conclusions.");
  }
  notes.push("The totals by kind count every request by the name it claims, whatever its address.");
  return notes;
}

/** Pure analysis over parsed entries. */
export function analyzeLogEntries(entries: Iterable<LogEntry | null>, files: string[] = [], options: LogOptions = {}): LogReport {
  const analyzer = createLogAnalyzer(options);
  for (const entry of entries) analyzer.add(entry);
  return analyzer.finish(files);
}

async function* readLines(stream: Readable): AsyncGenerator<string> {
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) yield line;
}

/** Read log files (plain or .gz, "-" for stdin) and analyse them. */
export async function analyzeLogFiles(paths: string[], stdin: Readable = process.stdin, options: LogOptions = {}): Promise<LogReport> {
  const analyzer = createLogAnalyzer(options);
  for (const path of paths) {
    const raw: Readable = path === "-" ? stdin : createReadStream(path);
    const stream = path.endsWith(".gz") ? raw.pipe(createGunzip()) : raw;
    for await (const line of readLines(stream)) {
      if (line.trim()) analyzer.add(parseLogLine(line));
    }
  }
  return analyzer.finish(paths);
}

const KIND_LABEL: Record<AgentKind, string> = { search: "AI search", user: "live answer", training: "training", mixed: "mixed use", classic: "classic search" };

const ipSummary = ({ verified, outside, unverified }: IpCheck): string =>
  [verified && `${verified} verified`, outside && `${outside} outside published ranges`, unverified && `${unverified} not verified`].filter(Boolean).join(", ");

export function formatLogsText(r: LogReport): string {
  const L: string[] = [];
  L.push(`geocheck logs  ${r.files.join(", ") || "(stdin)"}`);
  L.push(`${r.lines} requests${r.firstDay ? `, ${r.firstDay} to ${r.lastDay}` : ""}${r.unparsed ? `, ${r.unparsed} lines not recognised` : ""}`);
  L.push("");
  L.push(`AI search crawlers ${r.byKind.search}  ·  live-answer fetches ${r.byKind.user}  ·  training crawlers ${r.byKind.training}  ·  people from AI assistants ${r.referrals.reduce((n, x) => n + x.visits, 0)}`);
  L.push("");
  L.push("Agents");
  if (!r.agents.length) L.push("  None found.");
  for (const a of r.agents) {
    L.push(`  ${a.name.padEnd(22)} ${KIND_LABEL[a.kind].padEnd(15)} ${String(a.hits).padStart(6)} hits${a.refused ? `, ${a.refused} refused` : ""}${a.errors ? `, ${a.errors} server errors` : ""}`);
    if (a.ipCheck) L.push(`  ${"".padEnd(22)} IP addresses: ${ipSummary(a.ipCheck)}`);
  }
  if (r.liveAnswerPages.length) {
    L.push("", "Pages read during live AI answers");
    for (const p of r.liveAnswerPages.slice(0, 10)) L.push(`  ${String(p.hits).padStart(5)}  ${p.path}  (${p.agents.join(", ")}${p.outside ? `; ${p.outside} outside published ranges` : ""})`);
  }
  if (r.referrals.length) {
    L.push("", "Visits from AI assistants");
    for (const s of r.referrals) {
      L.push(`  ${s.source.padEnd(12)} ${String(s.visits).padStart(5)}  top: ${s.topLandingPages.slice(0, 3).map((p) => `${p.path} (${p.visits})`).join(", ")}`);
    }
  }
  if (r.notes.length) L.push("", "Notes", ...r.notes.map((n) => `  - ${n}`));
  return L.join("\n");
}

export function formatLogsMarkdown(r: LogReport): string {
  const L: string[] = [];
  L.push(`# AI traffic in server logs`, "");
  L.push(`${r.lines} requests${r.firstDay ? `, ${r.firstDay} to ${r.lastDay}` : ""}. Files: ${r.files.map((f) => `\`${f}\``).join(", ") || "stdin"}.`, "");
  L.push("| AI search crawlers | Live-answer fetches | Training crawlers | People from AI assistants |", "|---:|---:|---:|---:|");
  L.push(`| ${r.byKind.search} | ${r.byKind.user} | ${r.byKind.training} | ${r.referrals.reduce((n, x) => n + x.visits, 0)} |`, "");
  const checked = Boolean(r.ipLists);
  L.push("## Agents", "", `| Agent | Operator | Kind | Hits |${checked ? " IP verified | Outside ranges | Not verified |" : ""} Refused | First | Last |`, `|---|---|---|---:|${checked ? "---:|---:|---:|" : ""}---:|---|---|`);
  for (const a of r.agents) {
    const ip = checked ? ` ${a.ipCheck?.verified ?? ""} | ${a.ipCheck?.outside ?? ""} | ${a.ipCheck?.unverified ?? ""} |` : "";
    L.push(`| ${a.name} | ${a.operator} | ${KIND_LABEL[a.kind]} | ${a.hits} |${ip} ${a.refused} | ${a.firstDay ?? ""} | ${a.lastDay ?? ""} |`);
  }
  if (r.liveAnswerPages.length) {
    L.push("", "## Pages read during live AI answers", "", "| Page | Hits | Agents |", "|---|---:|---|");
    for (const p of r.liveAnswerPages) L.push(`| \`${p.path}\` | ${p.hits}${p.outside ? ` (${p.outside} outside published ranges)` : ""} | ${p.agents.join(", ")} |`);
  }
  if (r.referrals.length) {
    L.push("", "## Visits from AI assistants", "", "| Assistant | Visits | Top landing pages |", "|---|---:|---|");
    for (const s of r.referrals) L.push(`| ${s.source} | ${s.visits} | ${s.topLandingPages.slice(0, 5).map((p) => `\`${p.path}\` (${p.visits})`).join(", ")} |`);
  }
  if (r.notes.length) L.push("", "## Notes", "", ...r.notes.map((n) => `- ${n}`));
  return L.join("\n");
}
