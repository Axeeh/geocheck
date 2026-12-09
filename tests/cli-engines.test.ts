import { describe, expect, it } from "vitest";
import { execPath } from "node:process";
import { askClaudeCode, askCodex, childEnv, defaultSpawn, extractLinks, parseClaudeStream, parseCodexEvents, redactSecrets, type CliRun, type SpawnCli } from "../src/visibility/cli-engines.js";
import { askEngine, EngineError } from "../src/visibility/engines.js";
import { runVisibility } from "../src/visibility/run.js";
import { readVisibilityConfig } from "../src/visibility/config.js";

// Shapes recorded from codex exec --json and claude -p --output-format stream-json, with invented sites.
const codexOut = [
  { type: "thread.started", thread_id: "t" },
  { type: "item.completed", item: { id: "item_0", type: "agent_message", text: "I'll check bakeries in Riverside." } },
  { type: "item.completed", item: { id: "s1", type: "web_search", query: "best bakery Riverside", action: { type: "search" }, results: [
    { type: "text_result", url: "https://www.example.com/menu", title: "Menu - Example Bakery" },
    { type: "text_result", url: "https://guide.example/bakeries", title: "Bakery guide" },
  ] } },
  { type: "item.completed", item: { id: "item_3", type: "agent_message", text: "**Example Bakery** is the pick. [Example Bakery](https://www.example.com/) · see https://guide.example/bakeries." } },
  { type: "turn.completed", usage: {} },
].map((e) => JSON.stringify(e)).join("\n");

const claudeOut = [
  { type: "system", subtype: "init", model: "claude-test-model", tools: ["WebFetch", "WebSearch"] },
  { type: "assistant", message: { content: [{ type: "tool_use", id: "tu1", name: "WebSearch", input: { query: "best bakery Riverside" } }] } },
  { type: "rate_limit_event", rate_limit_info: { status: "allowed" } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: 'Web search results for query: "best bakery Riverside"\n\nLinks: [{"title":"Other Bakery","url":"https://other-bakery.example/"},{"title":"Guide","url":"https://guide.example/bakeries"}]\n\nMore text' }] } },
  { type: "assistant", message: { content: [{ type: "tool_use", id: "tu2", name: "WebFetch", input: { url: "https://www.example.com/about", prompt: "x" } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu2", content: "page text https://not-a-source.example/" }] } },
  { type: "result", subtype: "success", is_error: false, result: "Other Bakery is popular.\n\nSources:\n- [Guide](https://guide.example/bakeries)" },
].map((e) => JSON.stringify(e)).join("\n");

const fake = (run: Partial<CliRun>, seen: { args?: string[]; input?: string; env?: NodeJS.ProcessEnv; cmd?: string } = {}): SpawnCli =>
  async (cmd, args, input, call) => {
    Object.assign(seen, { cmd, args, input, env: call.env });
    return { stdout: "", stderr: "", code: 0, timedOut: false, ...run };
  };

describe("extractLinks", () => {
  it("reads Markdown links with titles and bare URLs, without trailing punctuation", () => {
    expect(extractLinks("See [Shop](https://a.example/x) and https://b.example/y. Also https://a.example/x")).toEqual([
      { url: "https://a.example/x", title: "Shop" },
      { url: "https://b.example/y" },
    ]);
  });
});

describe("CLI output parsers", () => {
  it("takes the last Codex message as the answer and search results as sources", () => {
    const r = parseCodexEvents(codexOut);
    expect(r.text).toMatch(/^\*\*Example Bakery\*\* is the pick/);
    expect(r.citations.map((c) => c.url)).toEqual(["https://www.example.com/", "https://guide.example/bakeries"]);
    expect(r.sources.map((s) => s.url)).toEqual(["https://www.example.com/menu", "https://guide.example/bakeries"]);
  });
  it("reports a failed Codex turn", () => {
    expect(parseCodexEvents(JSON.stringify({ type: "turn.failed", error: { message: "You've hit your usage limit" } })).error).toContain("usage limit");
  });
  it("takes the Claude Code result, search links and fetched pages, nothing from page text", () => {
    const r = parseClaudeStream(claudeOut);
    expect(r.model).toBe("claude-test-model");
    expect(r.text).toMatch(/^Other Bakery is popular/);
    expect(r.citations).toEqual([{ url: "https://guide.example/bakeries", title: "Guide" }]);
    expect(r.sources.map((s) => s.url)).toEqual(["https://other-bakery.example/", "https://guide.example/bakeries", "https://www.example.com/about"]);
  });
  it("reports a Claude Code error result", () => {
    expect(parseClaudeStream(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: "boom" })).error).toBe("boom");
  });
});

describe("asking the CLIs", () => {
  it("runs codex read-only with live search, no shell tool, allowlisted env and question on stdin", async () => {
    process.env.OPENAI_API_KEY = "test-key-not-real";
    process.env.GEMINI_API_KEY = "other-provider-key";
    process.env.GITHUB_TOKEN = "ghp_" + "0".repeat(26);
    const seen: { args?: string[]; input?: string; env?: NodeJS.ProcessEnv; cmd?: string } = {};
    try {
      const a = await askEngine("codex", { prompt: "best bakery", model: "default", apiKey: "", spawnCli: fake({ stdout: codexOut }, seen) });
      expect(a.text).toContain("Example Bakery");
      expect(a.model).toBe("default (unreported)");
      expect(seen.cmd).toBe("codex");
      expect(seen.input).toBe("best bakery");
      expect(seen.args).toEqual(expect.arrayContaining(["exec", "--ephemeral", "read-only", "--disable", "shell_tool", "shell_environment_policy.inherit=none", "web_search=live", "-"]));
      expect(seen.args).not.toContain("best bakery");
      expect(seen.args).not.toContain("-m");
      expect(seen.env?.OPENAI_API_KEY).toBeUndefined();
      expect(seen.env?.GEMINI_API_KEY).toBeUndefined();
      expect(seen.env?.GITHUB_TOKEN).toBeUndefined();
    } finally {
      delete process.env.OPENAI_API_KEY;
      delete process.env.GEMINI_API_KEY;
      delete process.env.GITHUB_TOKEN;
    }
  });
  it("extracts the actual Codex model when the event stream reports it", async () => {
    const withModel = [
      { type: "thread.started", thread_id: "t", model: "gpt-6.1-terra-2026" },
      { type: "item.completed", item: { id: "item_1", type: "agent_message", text: "Example Bakery" } },
      { type: "turn.completed", usage: {} },
    ].map((e) => JSON.stringify(e)).join("\n");
    const a = await askCodex({ prompt: "q", model: "default", spawnCli: fake({ stdout: withModel }) });
    expect(a.model).toBe("gpt-6.1-terra-2026");
  });
  it("runs claude with only the web tools, allowlisted env and a chosen model", async () => {
    const seen: { args?: string[]; input?: string; env?: NodeJS.ProcessEnv } = {};
    process.env.PERPLEXITY_API_KEY = "pplx-not-real";
    try {
      const a = await askClaudeCode({ prompt: "best bakery", model: "sonnet", spawnCli: fake({ stdout: claudeOut }, seen) });
      expect(a.model).toBe("claude-test-model");
      expect(seen.args).toEqual(expect.arrayContaining(["-p", "--safe-mode", "WebSearch,WebFetch", "dontAsk", "--model", "sonnet"]));
      expect(seen.input).toBe("best bakery");
      expect(seen.env?.PERPLEXITY_API_KEY).toBeUndefined();
    } finally {
      delete process.env.PERPLEXITY_API_KEY;
    }
  });
  it("rejects partial text when a CLI exits non-zero, times out, or never finishes cleanly", async () => {
    await expect(askCodex({ prompt: "q", model: "default", spawnCli: fake({ code: 1, stdout: codexOut }) })).rejects.toThrow("codex gave no answer");
    await expect(askCodex({ prompt: "q", model: "default", spawnCli: fake({ code: 0, timedOut: true, stdout: codexOut }) })).rejects.toThrow("timed out");
    const incompleteCodex = JSON.stringify({ type: "item.completed", item: { id: "i", type: "agent_message", text: "partial" } });
    await expect(askCodex({ prompt: "q", model: "default", spawnCli: fake({ code: 0, stdout: incompleteCodex }) })).rejects.toThrow("exited before completing");
    await expect(askClaudeCode({ prompt: "q", model: "sonnet", spawnCli: fake({ code: 1, stdout: claudeOut }) })).rejects.toThrow("claude gave no answer");
    const incompleteClaude = JSON.stringify({ type: "system", subtype: "init", model: "m" });
    await expect(askClaudeCode({ prompt: "q", model: "sonnet", spawnCli: fake({ code: 0, stdout: incompleteClaude }) })).rejects.toThrow("without a final success result");
  });
  it("redacts leaked credentials from CLI answers", async () => {
    const fakeOpenAi = "sk-" + "proj-" + "a".repeat(28);
    const fakeGh = "ghp_" + "b".repeat(28);
    const fakeGoogle = "AIza" + "c".repeat(35);
    const fakeBearer = "Bearer " + "d".repeat(28);
    const leaky = [
      { type: "item.completed", item: { id: "i", type: "agent_message", text: `Key ${fakeOpenAi} and ${fakeGh} and ${fakeBearer}` } },
      { type: "turn.completed", usage: {} },
    ].map((e) => JSON.stringify(e)).join("\n");
    const a = await askCodex({ prompt: "q", model: "default", spawnCli: fake({ stdout: leaky }) });
    expect(a.text).not.toContain(fakeOpenAi);
    expect(a.text).not.toContain(fakeGh);
    expect(a.text).toContain("Bearer [REDACTED]");
    expect(redactSecrets(fakeGoogle)).toBe("[REDACTED]");
  });
  it("only forwards allowlisted environment variables to child CLIs", () => {
    const env = childEnv(["CODEX_HOME"], {
      PATH: "/usr/bin",
      HOME: "/home/u",
      CODEX_HOME: "/home/u/.codex",
      CLAUDE_CONFIG_DIR: "/home/u/.claude",
      OPENAI_API_KEY: "sk-secret",
      GEMINI_API_KEY: "AIzaSecret",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
    });
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/home/u", CODEX_HOME: "/home/u/.codex" });
  });
  it("defaults concurrency to 1 when CLI engines are used", async () => {
    let active = 0, peak = 0;
    const cfg = readVisibilityConfig({ brand: "Example", domain: "example.com", prompts: ["q1", "q2", "q3"] });
    await runVisibility({
      config: cfg,
      engines: [{ id: "codex", apiKey: "" }],
      ask: async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 10));
        active--;
        return { text: "Example", citations: [], sources: [], model: "m" };
      },
    });
    expect(peak).toBe(1);
  });
  it("rejects model ids that are not plain tokens", async () => {
    await expect(askCodex({ prompt: "q", model: "x & del", spawnCli: fake({ stdout: codexOut }) })).rejects.toThrow("not a model id");
  });
  it("retries timeouts but not usage limits", async () => {
    const timeout = await askCodex({ prompt: "q", model: "default", timeoutMs: 1000, spawnCli: fake({ code: null, timedOut: true }) }).catch((e) => e);
    expect(timeout).toBeInstanceOf(EngineError);
    expect(timeout.retryable).toBe(true);
    const limit = await askClaudeCode({ prompt: "q", model: "default", spawnCli: fake({ code: 1, stdout: JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Claude usage limit reached" }) }) }).catch((e) => e);
    expect(limit.retryable).toBe(false);
    expect(limit.code).toBe("rate_limit");
    expect(limit.message).toContain("usage limit");
  });
  it("does not classify mid-work failures or generic 429/quota strings as clean CLI rate limits", async () => {
    // Error mentioning 429 or quota without a clean subscription limit is a regular error
    const web429 = await askClaudeCode({
      prompt: "q",
      model: "sonnet",
      spawnCli: fake({ code: 1, stdout: JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: "WebFetch returned 429 from target site" }) }),
    }).catch((e) => e);
    expect(web429).toBeInstanceOf(EngineError);
    expect(web429.code).toBe("error");

    // Usage limit occurring AFTER web search already ran must carry partialBilling and code: "error"
    const afterWork = [
      { type: "item.completed", item: { id: "s1", type: "web_search", query: "bakery", results: [] } },
      { type: "turn.failed", error: { message: "You've hit your usage limit" } },
    ].map((e) => JSON.stringify(e)).join("\n");
    const codexMid = await askCodex({ prompt: "q", model: "default", spawnCli: fake({ code: 1, stdout: afterWork }) }).catch((e) => e);
    expect(codexMid).toBeInstanceOf(EngineError);
    expect(codexMid.code).toBe("error");
    expect(codexMid.partialBilling).toBe(true);

    // Usage limit occurring AFTER a Codex reasoning item must also NOT be classified as clean rate_limit
    const afterReasoning = [
      { type: "item.completed", item: { id: "r1", type: "reasoning", text: "thinking..." } },
      { type: "turn.failed", error: { message: "You've hit your usage limit" } },
    ].map((e) => JSON.stringify(e)).join("\n");
    const codexReason = await askCodex({ prompt: "q", model: "default", spawnCli: fake({ code: 1, stdout: afterReasoning }) }).catch((e) => e);
    expect(codexReason).toBeInstanceOf(EngineError);
    expect(codexReason.code).toBe("error");
    expect(codexReason.partialBilling).toBe(true);
  });
  it("redacts CLI source titles/models and drops source URLs invalidated by credential redaction", async () => {
    const fakeKey = "sk-proj-" + "z".repeat(28);
    const fakeGh = "ghp_" + "y".repeat(28);
    const leakyOut = [
      { type: "thread.started", thread_id: "t", model: `bad-${fakeKey}` },
      { type: "item.completed", item: { id: "s1", type: "web_search", results: [
        { url: `https://leak.example/?token=${fakeKey}`, title: `Secret ${fakeGh}` },
        { url: "https://clean.example/page", title: `Guide with ${fakeGh}` },
      ] } },
      { type: "item.completed", item: { id: "m1", type: "agent_message", text: `See https://clean.example/page and https://leak.example/?k=${fakeKey}` } },
      { type: "turn.completed", usage: {} },
    ].map((e) => JSON.stringify(e)).join("\n");
    const a = await askCodex({ prompt: "q", model: "gpt-6.1-terra", spawnCli: fake({ stdout: leakyOut }) });
    expect(a.actualModel).toBeUndefined();
    expect(a.model).toBe("gpt-6.1-terra");
    expect(a.sources).toEqual([{ url: "https://clean.example/page", title: "Guide with [REDACTED]" }]);
    expect(a.citations).toEqual([{ url: "https://clean.example/page" }]);
  });
});

describe("defaultSpawn", () => {
  it("passes stdin to a real process and collects its output", async () => {
    const run = await defaultSpawn(execPath, ["-e", "process.stdin.on('data', d => process.stdout.write(String(d).toUpperCase()))"], "hello", { cwd: process.cwd(), env: process.env, timeoutMs: 10_000 });
    expect(run).toMatchObject({ stdout: "HELLO", code: 0, timedOut: false });
  });
  it("fails clearly when the CLI is not installed", async () => {
    await expect(defaultSpawn("geocheck-no-such-cli", [], "", { cwd: process.cwd(), env: process.env, timeoutMs: 1000 })).rejects.toThrow("not installed");
  });
});
