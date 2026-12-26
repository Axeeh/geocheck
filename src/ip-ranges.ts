/**
 * Check the address behind an AI crawler's user agent against the ranges its
 * operator publishes. A user agent is a claim; an address inside the
 * operator's own list backs it up.
 *
 * "unverified" is the answer whenever the check cannot be made: no published
 * list, a list that could not be read, or no usable address in the log. Only a
 * list that was read in full can place an address "outside" it.
 */
import { BlockList, isIP } from "node:net";
import { DEFAULT_USER_AGENT } from "./audit.js";
import { createFetcher } from "./fetch.js";

export interface IpRangeSource {
  /** JSON file on the operator's own site: { creationTime, prefixes: [{ ipv4Prefix | ipv6Prefix }] }. */
  url: string;
  /** Names in `AI_AGENTS` the file covers. */
  agents: string[];
}

/**
 * Files linked from each operator's crawler documentation (see
 * docs/logs-and-analytics.md). Agents left out have no list we could find.
 */
export const IP_RANGE_SOURCES: readonly IpRangeSource[] = [
  { url: "https://openai.com/searchbot.json", agents: ["OAI-SearchBot"] },
  { url: "https://openai.com/chatgpt-user.json", agents: ["ChatGPT-User"] },
  { url: "https://openai.com/gptbot.json", agents: ["GPTBot"] },
  { url: "https://www.perplexity.ai/perplexitybot.json", agents: ["PerplexityBot"] },
  { url: "https://www.perplexity.ai/perplexity-user.json", agents: ["Perplexity-User"] },
  { url: "https://claude.com/crawling/bots.json", agents: ["Claude-SearchBot", "Claude-User", "ClaudeBot"] },
  { url: "https://mistral.ai/mistralai-user-ips.json", agents: ["MistralAI-User"] },
  { url: "https://duckduckgo.com/duckassistbot.json", agents: ["DuckAssistBot"] },
  { url: "https://index.commoncrawl.org/ccbot.json", agents: ["CCBot"] },
  { url: "https://amzndevresources.com/amazonbot/amazonbot-ip-addresses.json", agents: ["Amazonbot"] },
  { url: "https://search.developer.apple.com/applebot.json", agents: ["Applebot"] },
  { url: "https://developers.google.com/static/crawling/ipranges/common-crawlers.json", agents: ["Googlebot"] },
  { url: "https://www.bing.com/toolbox/bingbot.json", agents: ["bingbot"] },
];

/** `outside`: not in the operator's published ranges. `unverified`: could not be checked, never "fake". */
export type IpVerdict = "verified" | "outside" | "unverified";

export interface IpList {
  url: string;
  agents: string[];
  status: "read" | "unavailable";
  /** Ranges in the file, when read. */
  prefixes?: number;
  /** Date the operator gives the file, as written there. */
  created?: string;
  /** Why the file could not be used. */
  error?: string;
}

export interface IpRanges {
  lists: IpList[];
  check(agent: string, ip: string | null | undefined): IpVerdict;
}

type Family = "ipv4" | "ipv6";
interface ParsedRanges { blocks: BlockList; families: Set<Family>; prefixes: number; created?: string }

/** Parse an operator's file. Throws when any entry is unreadable: a partial list cannot say "outside". */
export function parseIpRanges(json: string): ParsedRanges {
  const data = JSON.parse(json.replace(/^\uFEFF/, "")) as { creationTime?: unknown; prefixes?: unknown } | null;
  if (!data || !Array.isArray(data.prefixes) || !data.prefixes.length) throw new Error("no prefixes in the file");
  const blocks = new BlockList();
  const families = new Set<Family>();
  let prefixes = 0;
  for (const entry of data.prefixes as ({ ipv4Prefix?: unknown; ipv6Prefix?: unknown } | null)[]) {
    if (entry?.ipv4Prefix === undefined && entry?.ipv6Prefix === undefined) throw new Error(`unreadable range ${JSON.stringify(entry)}`);
    for (const [family, version, max, value] of [
      ["ipv4", 4, 32, entry.ipv4Prefix], ["ipv6", 6, 128, entry.ipv6Prefix],
    ] as const) {
      if (value === undefined) continue;
      // Amazon lists single addresses without a length.
      const m = typeof value === "string" ? /^([^/\s]+)(?:\/(\d{1,3}))?$/.exec(value.trim()) : null;
      const length = m?.[2] === undefined ? max : Number(m[2]);
      if (!m || isIP(m[1]) !== version || length > max) throw new Error(`unreadable range ${JSON.stringify(value)}`);
      blocks.addSubnet(m[1], length, family);
      families.add(family);
      prefixes++;
    }
  }
  return { blocks, families, prefixes, ...(typeof data.creationTime === "string" ? { created: data.creationTime } : {}) };
}

const NOT_PUBLIC = new BlockList();
for (const [net, length] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.168.0.0", 16], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) {
  NOT_PUBLIC.addSubnet(net, length, "ipv4");
}
for (const [net, length] of [["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) NOT_PUBLIC.addSubnet(net, length, "ipv6");

/**
 * The visitor's public address, or null when the log does not really have it:
 * a host name, a private address (the log saw a proxy), or an address masked
 * for privacy, which ends in ".0" or "::".
 */
export function publicAddress(raw: string | null | undefined): { ip: string; family: Family } | null {
  let ip = (raw ?? "").trim();
  // "192.0.2.1:443" and "[2001:db8::1]:443", as some load balancers write them.
  ip = /^\[([^\]]+)\](?::\d+)?$/.exec(ip)?.[1] ?? /^(\d+(?:\.\d+){3}):\d+$/.exec(ip)?.[1] ?? ip;
  const version = isIP(ip);
  if (!version || ip.includes("%")) return null;
  let family: Family = version === 4 ? "ipv4" : "ipv6";
  if (version === 6) {
    // URL normalization compresses IPv6 and represents mapped IPv4 in hex.
    ip = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
    if (mapped) {
      const high = Number.parseInt(mapped[1], 16);
      const low = Number.parseInt(mapped[2], 16);
      ip = [high >>> 8, high & 255, low >>> 8, low & 255].join(".");
      family = "ipv4";
    }
  }
  if (family === "ipv4" ? ip.endsWith(".0") : ip.endsWith("::")) return null;
  return NOT_PUBLIC.check(ip, family) ? null : { ip, family };
}

/**
 * Download the published lists. Only these files are requested: nothing from
 * the log is sent. A list that fails is `unavailable`, and its agents stay
 * unverified.
 */
export async function loadIpRanges({ fetch, timeoutMs = 15000, sources = IP_RANGE_SOURCES }: {
  /** Injected fetch, for tests. */
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  /** One source per agent, so a verdict never depends on which download completes first. */
  sources?: readonly IpRangeSource[];
} = {}): Promise<IpRanges> {
  const configured = new Set<string>();
  for (const { agents } of sources) for (const agent of agents) {
    if (configured.has(agent)) throw new Error(`More than one published IP list configured for ${agent}`);
    configured.add(agent);
  }
  const http = createFetcher({ userAgent: DEFAULT_USER_AGENT, timeoutMs, fetchImpl: fetch });
  const byAgent = new Map<string, ParsedRanges>();
  const lists = await Promise.all(sources.map(async ({ url, agents }): Promise<IpList> => {
    const r = await http.get(url);
    if (r.status !== 200) return { url, agents, status: "unavailable", error: r.error ?? `status ${r.status}` };
    try {
      const ranges = parseIpRanges(r.body);
      for (const agent of agents) byAgent.set(agent, ranges);
      return { url, agents, status: "read", prefixes: ranges.prefixes, ...(ranges.created ? { created: ranges.created } : {}) };
    } catch (e) {
      return { url, agents, status: "unavailable", error: (e as Error).message.slice(0, 120) };
    }
  }));
  return {
    lists,
    check(agent, raw) {
      const ranges = byAgent.get(agent);
      const address = publicAddress(raw);
      // A list without IPv6 ranges says nothing about an IPv6 address.
      if (!ranges || !address || !ranges.families.has(address.family)) return "unverified";
      return ranges.blocks.check(address.ip, address.family) ? "verified" : "outside";
    },
  };
}
