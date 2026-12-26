import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AI_AGENTS } from "../src/ai-agents.js";
import { logsCommand } from "../src/commands.js";
import { IP_RANGE_SOURCES, loadIpRanges, parseIpRanges, publicAddress } from "../src/ip-ranges.js";
import { analyzeLogEntries, formatLogsMarkdown, formatLogsText, parseLogLine } from "../src/logs.js";
import { fakeFetch } from "./helpers.js";

const list = (...prefixes: Record<string, string>[]) => JSON.stringify({ creationTime: "2026-12-01T00:00:00Z", prefixes });
const GPT = "https://ranges.example/gptbot.json", USER = "https://ranges.example/user.json", BROKEN = "https://ranges.example/broken.json", GONE = "https://ranges.example/gone.json";
const sources = [
  { url: GPT, agents: ["GPTBot"] },
  { url: USER, agents: ["ChatGPT-User"] },
  { url: BROKEN, agents: ["PerplexityBot"] },
  { url: GONE, agents: ["CCBot"] },
];
const fetch = fakeFetch({
  [GPT]: list({ ipv4Prefix: "192.0.2.0/25" }, { ipv6Prefix: "2001:db8:1::/48" }),
  [USER]: list({ ipv4Prefix: "198.51.100.7" }),
  [BROKEN]: "<html>Not a list</html>",
});
const ranges = () => loadIpRanges({ fetch, sources });
const line = (ip: string, ua: string, status = 200, path = "/menu") =>
  parseLogLine(`${ip} - - [03/Dec/2026:10:00:00 +0000] "GET ${path} HTTP/1.1" ${status} 5 "-" "Mozilla/5.0 (compatible; ${ua}/1.0)"`);

describe("published IP ranges", () => {
  it("lists each agent once, by a name geocheck knows, over https", () => {
    const names = IP_RANGE_SOURCES.flatMap((s) => s.agents);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(AI_AGENTS.map((a) => a.name)).toContain(name);
    for (const { url } of IP_RANGE_SOURCES) expect(url).toMatch(/^https:\/\//);
  });
  it("reads ranges and single addresses, and rejects a list it cannot read in full", () => {
    const parsed = parseIpRanges(list({ ipv4Prefix: "192.0.2.0/28" }, { ipv4Prefix: "198.51.100.7" }, { ipv6Prefix: "2001:db8::/32" }));
    expect(parsed).toMatchObject({ prefixes: 3, created: "2026-12-01T00:00:00Z" });
    expect(parsed.blocks.check("198.51.100.8", "ipv4")).toBe(false);
    for (const bad of ["192.0.2.0/33", "nonsense", "192.0.2.0/", ""]) expect(() => parseIpRanges(list({ ipv4Prefix: "192.0.2.1" }, { ipv4Prefix: bad }))).toThrow();
    expect(() => parseIpRanges(list())).toThrow();
    expect(() => parseIpRanges("null")).toThrow();
  });
  it("uses both families when a prefix entry lists both", () => {
    const parsed = parseIpRanges(list({ ipv4Prefix: "192.0.2.0/28", ipv6Prefix: "2001:db8::/32" }));
    expect(parsed.prefixes).toBe(2);
    expect(parsed.blocks.check("192.0.2.9", "ipv4")).toBe(true);
    expect(parsed.blocks.check("2001:db8::9", "ipv6")).toBe(true);
    expect(() => parseIpRanges(list({ ipv4Prefix: "192.0.2.0/28", ipv6Prefix: "192.0.2.9" }))).toThrow();
  });
  it("rejects multiple sources for one agent before fetching", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    await expect(loadIpRanges({ fetch, sources: [
      { url: GPT, agents: ["GPTBot"] }, { url: BROKEN, agents: ["GPTBot"] },
    ] })).rejects.toThrow("More than one published IP list configured for GPTBot");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("only uses addresses that identify the visitor", () => {
    expect(publicAddress("192.0.2.9")?.ip).toBe("192.0.2.9");
    expect(publicAddress("192.0.2.9:443")?.ip).toBe("192.0.2.9");
    expect(publicAddress("::ffff:192.0.2.9")).toEqual({ ip: "192.0.2.9", family: "ipv4" });
    expect(publicAddress("0:0:0:0:0:ffff:192.0.2.9")).toEqual({ ip: "192.0.2.9", family: "ipv4" });
    expect(publicAddress("[::ffff:c000:209]:443")).toEqual({ ip: "192.0.2.9", family: "ipv4" });
    expect(publicAddress("::ffff:c000:200")).toBeNull();
    expect(publicAddress("::ffff:a00:1")).toBeNull();
    expect(publicAddress("[2001:DB8:1::5]:443")).toEqual({ ip: "2001:db8:1::5", family: "ipv6" });
    for (const unusable of [null, "", "crawler.example", "10.1.2.3", "172.20.0.5", "127.0.0.1", "::1", "fd00::1", "fe80::1%eth0", "192.0.2.0", "2001:db8:1::", "2001:db8:1:0:0:0:0:0", "192.0.2.xxx"]) {
      expect(publicAddress(unusable), String(unusable)).toBeNull();
    }
  });
  it("answers outside only when the list was read and covers that IP version", async () => {
    const r = await ranges();
    expect(r.check("GPTBot", "192.0.2.9")).toBe("verified");
    expect(r.check("GPTBot", "2001:db8:1::5")).toBe("verified");
    expect(r.check("GPTBot", "192.0.2.200")).toBe("outside");
    expect(r.check("GPTBot", "10.0.0.1")).toBe("unverified");
    expect(r.check("ChatGPT-User", "2001:db8:1::5")).toBe("unverified"); // IPv4-only list
    expect(r.check("ChatGPT-User", "::ffff:c633:6407")).toBe("verified");
    expect(r.check("PerplexityBot", "192.0.2.200")).toBe("unverified"); // unreadable list
    expect(r.check("CCBot", "192.0.2.200")).toBe("unverified"); // 404
    expect(r.check("Bytespider", "192.0.2.200")).toBe("unverified"); // no list
    expect(r.lists.map((l) => l.status)).toEqual(["read", "read", "unavailable", "unavailable"]);
  });
  it("leaves everything unverified without a network", async () => {
    const r = await loadIpRanges({ sources, fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof globalThis.fetch });
    expect(r.lists.every((l) => l.status === "unavailable")).toBe(true);
    expect(r.check("GPTBot", "203.0.113.9")).toBe("unverified");
  });
});

describe("logs with checked addresses", () => {
  it("reads the address from JSON logs", () => {
    const ua = "Mozilla/5.0 (compatible; GPTBot/1.1)";
    expect(parseLogLine(JSON.stringify({ ClientIP: "192.0.2.9", ClientRequestUserAgent: ua, ClientRequestPath: "/" }))?.ip).toBe("192.0.2.9");
    expect(parseLogLine(JSON.stringify({ proxy: { clientIp: "2001:db8:1::5", userAgent: [ua], path: "/" } }))?.ip).toBe("2001:db8:1::5");
    expect(parseLogLine(JSON.stringify({ user_agent: ua, path: "/" }))?.ip).toBeNull();
  });
  it("counts each answer apart and explains what was not verified", async () => {
    const report = analyzeLogEntries([
      line("192.0.2.9", "GPTBot"), line("203.0.113.5", "GPTBot"), line("192.0.2.0", "GPTBot"),
      line("198.51.100.7", "ChatGPT-User"), line("203.0.113.5", "ChatGPT-User", 200), line("203.0.113.5", "ChatGPT-User", 403),
      line("203.0.113.5", "PerplexityBot"), line("203.0.113.5", "Bytespider"),
    ], ["access.log"], { ipRanges: await ranges() });
    const check = (name: string) => report.agents.find((a) => a.name === name)?.ipCheck;
    expect(check("GPTBot")).toEqual({ verified: 1, outside: 1, unverified: 1, list: "read" });
    expect(check("ChatGPT-User")).toEqual({ verified: 1, outside: 2, unverified: 0, list: "read" });
    expect(check("PerplexityBot")).toEqual({ verified: 0, outside: 0, unverified: 1, list: "unavailable" });
    expect(check("Bytespider")).toEqual({ verified: 0, outside: 0, unverified: 1, list: "none" });
    expect(report.byKind).toMatchObject({ user: 3, training: 4, search: 1 });
    expect(report.liveAnswerPages).toEqual([{ path: "/menu", hits: 2, agents: ["ChatGPT-User"], outside: 1 }]);
    const notes = report.notes.join("\n");
    expect(notes).toContain("ChatGPT-User was refused (401/403/429) on 1 of 3");
    expect(notes).toContain("1 of the refused requests came from outside");
    expect(notes).toContain(`PerplexityBot (${BROKEN}`);
    expect(notes).not.toContain("CCBot");
    expect(notes).toContain("no published IP list: Bytespider");
    expect(notes).not.toContain("CDN");
    expect(formatLogsText(report)).toContain("1 verified, 1 outside published ranges, 1 not verified");
    expect(formatLogsMarkdown(report)).toContain("| GPTBot | OpenAI | training | 3 | 1 | 1 | 1 | 0 |");
  });
  it("warns that the log may hold a proxy's address when nothing matches", async () => {
    const report = analyzeLogEntries([line("203.0.113.5", "GPTBot")], [], { ipRanges: await ranges() });
    expect(report.notes.some((n) => n.includes("CDN or proxy"))).toBe(true);
  });
  it("adds nothing when the check was not asked for", () => {
    const report = analyzeLogEntries([line("192.0.2.9", "GPTBot")]);
    expect(report.agents[0]).not.toHaveProperty("ipCheck");
    expect(report).not.toHaveProperty("ipLists");
    expect(formatLogsMarkdown(report)).toContain("| Agent | Operator | Kind | Hits | Refused |");
  });
});

describe("geocheck logs --verify-ips", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("downloads only the lists, and only when asked", async () => {
    const dir = await mkdtemp(join(tmpdir(), "geocheck-ips-"));
    const requested: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => { requested.push(url); return new Response(list({ ipv4Prefix: "192.0.2.0/25" })); });
    vi.spyOn(process.stdout, "write").mockReturnValue(true);
    try {
      const log = join(dir, "access.log"), out = join(dir, "out.json");
      await writeFile(log, '192.0.2.9 - - [03/Dec/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 1 "-" "GPTBot/1.1"\n');
      expect(await logsCommand([log, "--format", "json", "-o", out])).toBe(0);
      expect(requested).toEqual([]);
      expect(await logsCommand([log, "--verify-ips", "--format", "json", "-o", out])).toBe(0);
      expect(requested.sort()).toEqual(IP_RANGE_SOURCES.map((s) => s.url).sort());
      expect(JSON.parse(await readFile(out, "utf8")).agents[0].ipCheck).toMatchObject({ verified: 1, list: "read" });
    } finally {
      vi.restoreAllMocks();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
