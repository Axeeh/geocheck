import { describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyReferrer, classifyUserAgent, ga4SourceRegex } from "../src/ai-agents.js";
import { analyzeLogEntries, analyzeLogFiles, formatLogsMarkdown, formatLogsText, parseLogLine } from "../src/logs.js";

const UA = {
  chatgptUser: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
  searchBot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot",
  gptBot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot",
  perplexity: "Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)",
  claudeUser: "Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)",
  browser: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36",
};
const clf = (path: string, status: number, ua: string, referer = "-", date = "03/Dec/2026:10:00:00 +0000") =>
  `203.0.113.9 - - [${date}] "GET ${path} HTTP/1.1" ${status} 512 "${referer}" "${ua}"`;

describe("AI agent and referrer lists", () => {
  it("classifies by product token without confusing related names", () => {
    expect(classifyUserAgent(UA.chatgptUser)).toMatchObject({ name: "ChatGPT-User", kind: "user" });
    expect(classifyUserAgent(UA.gptBot)).toMatchObject({ name: "GPTBot", kind: "training" });
    expect(classifyUserAgent(UA.searchBot)).toMatchObject({ name: "OAI-SearchBot", kind: "search" });
    expect(classifyUserAgent(UA.claudeUser)).toMatchObject({ name: "Claude-User", kind: "user" });
    expect(classifyUserAgent(UA.browser)).toBeNull();
  });
  it("recognises assistants from referrers and utm_source values", () => {
    expect(classifyReferrer("https://chatgpt.com/")).toBe("ChatGPT");
    expect(classifyReferrer("chatgpt.com")).toBe("ChatGPT");
    expect(classifyReferrer("https://www.perplexity.ai/search?q=x")).toBe("Perplexity");
    expect(classifyReferrer("https://notchatgpt.com/")).toBeNull();
    expect(classifyReferrer("https://www.google.com/")).toBeNull();
  });
  it("builds a GA4 regex that matches sources and subdomains, and nothing else", () => {
    const re = new RegExp(ga4SourceRegex());
    for (const s of ["chatgpt.com", "perplexity.ai", "www.perplexity.ai", "gemini.google.com", "claude.ai", "copilot.microsoft.com"]) expect(re.test(s)).toBe(true);
    for (const s of ["google", "fakechatgpt.com", "chatgpt.com.evil.example", "claude.ai.example"]) expect(re.test(s)).toBe(false);
  });
});

describe("parseLogLine", () => {
  it("reads the combined log format", () => {
    expect(parseLogLine(clf("/menu?x=1", 200, UA.chatgptUser, "https://chatgpt.com/"))).toEqual({
      day: "2026-12-03", path: "/menu?x=1", status: 200, userAgent: UA.chatgptUser, referer: "https://chatgpt.com/", ip: "203.0.113.9",
    });
  });
  it("reads JSON lines with Cloudflare-style and nested field names", () => {
    expect(parseLogLine(JSON.stringify({ ClientRequestUserAgent: UA.perplexity, ClientRequestPath: "/", EdgeResponseStatus: 403, EdgeStartTimestamp: 1_796_000_000_000_000_000 })))
      .toMatchObject({ path: "/", status: 403, userAgent: UA.perplexity, day: "2026-11-30" });
    expect(parseLogLine(JSON.stringify({ timestamp: "2026-12-02T08:00:00Z", request: { url: "https://example.com/a?b=1", headers: { "user-agent": UA.browser, referer: "https://claude.ai/" } }, response: { status: 200 } })))
      .toMatchObject({ path: "/a?b=1", referer: "https://claude.ai/", day: "2026-12-02", status: 200 });
    expect(parseLogLine(JSON.stringify({ proxy: { userAgent: [UA.claudeUser], path: "/p", statusCode: 200 }, timestampInMs: 1_796_000_000_000 })))
      .toMatchObject({ userAgent: UA.claudeUser, path: "/p" });
  });
  it("returns null for lines it cannot read", () => {
    expect(parseLogLine("garbage")).toBeNull();
    expect(parseLogLine("{not json")).toBeNull();
    expect(parseLogLine(JSON.stringify({ message: "no fields" }))).toBeNull();
  });
});

describe("analyzeLogEntries", () => {
  const lines = [
    clf("/", 200, UA.searchBot),
    clf("/menu", 200, UA.chatgptUser),
    clf("/menu", 200, UA.chatgptUser, "-", "04/Dec/2026:09:00:00 +0000"),
    clf("/style.css", 200, UA.chatgptUser),
    clf("/", 403, UA.perplexity),
    clf("/", 403, UA.perplexity),
    clf("/", 200, UA.gptBot),
    clf("/menu", 200, UA.browser, "https://chatgpt.com/"),
    clf("/contact?utm_source=chatgpt.com", 200, UA.browser),
    clf("/logo.png", 200, UA.browser, "https://chatgpt.com/"),
    clf("/missing", 404, UA.browser, "https://perplexity.ai/"),
    clf("/", 200, UA.browser, "https://www.google.com/"),
    "not a log line",
  ];
  const report = analyzeLogEntries(lines.map(parseLogLine), ["access.log"]);

  it("counts agents by kind and flags refused answer engines", () => {
    expect(report.lines).toBe(13);
    expect(report.unparsed).toBe(1);
    expect(report.byKind).toMatchObject({ search: 3, user: 3, training: 1 });
    expect(report.agents.find((a) => a.name === "PerplexityBot")).toMatchObject({ hits: 2, refused: 2 });
    expect(report.notes.some((n) => n.startsWith("PerplexityBot was refused"))).toBe(true);
    expect(report.firstDay).toBe("2026-12-03");
    expect(report.lastDay).toBe("2026-12-04");
  });
  it("lists pages read in live answers, without assets", () => {
    expect(report.liveAnswerPages).toEqual([{ path: "/menu", hits: 2, agents: ["ChatGPT-User"] }]);
  });
  it("counts human visits from assistants via referrer or utm_source, pages only", () => {
    expect(report.referrals).toEqual([{ source: "ChatGPT", visits: 2, topLandingPages: [{ path: "/contact", visits: 1 }, { path: "/menu", visits: 1 }] }]);
    expect(report.daily.find((d) => d.day === "2026-12-03")).toMatchObject({ referrals: 2, user: 2 });
  });
  it("formats text and Markdown", () => {
    expect(formatLogsText(report)).toContain("Pages read during live AI answers");
    expect(formatLogsMarkdown(report)).toContain("| ChatGPT | 2 |");
  });
  it("says when no live answer read the site", () => {
    expect(analyzeLogEntries([parseLogLine(clf("/", 200, UA.browser))]).notes.some((n) => n.startsWith("No user-triggered"))).toBe(true);
  });
});

describe("analyzeLogFiles", () => {
  it("reads plain and gzipped files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "geocheck-logs-"));
    try {
      await writeFile(join(dir, "a.log"), `${clf("/", 200, UA.chatgptUser)}\n\n`);
      await writeFile(join(dir, "b.log.gz"), gzipSync(`${clf("/", 200, UA.searchBot)}\n`));
      const report = await analyzeLogFiles([join(dir, "a.log"), join(dir, "b.log.gz")]);
      expect(report.lines).toBe(2);
      expect(report.byKind).toMatchObject({ user: 1, search: 1 });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
