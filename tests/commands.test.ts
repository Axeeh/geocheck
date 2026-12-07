import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);
// No provider keys reach the CLI in tests: nothing here may call a paid API.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(OPENAI|PERPLEXITY|GEMINI|GOOGLE|ANTHROPIC)_API_KEY$/.test(k)));
const cli = async (...args: string[]) => {
  try { return { ...await exec(process.execPath, ["--import", "tsx", fileURLToPath(new URL("../src/cli.ts", import.meta.url)), ...args], { env }), code: 0 }; }
  catch (error) { const e = error as { stdout: string; stderr: string; code: number }; return { stdout: e.stdout, stderr: e.stderr, code: e.code }; }
};
let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "geocheck-cmd-")); });
afterAll(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

describe("geocheck visibility", () => {
  it("prints an example config that validates", async () => {
    const r = await cli("visibility", "--init");
    expect(r.code).toBe(0);
    const path = join(dir, "visibility.json");
    await writeFile(path, r.stdout);
    const plan = await cli("visibility", path, "--dry-run", "--runs", "3");
    expect(plan.code).toBe(0);
    expect(plan.stdout).toContain("5 questions x 4 engines x 3 runs = 60 calls");
    expect(plan.stdout).toContain("(no API key, set OPENAI_API_KEY)");
  });
  it("refuses to run without an API key or with a bad config", async () => {
    const path = join(dir, "v.json");
    await writeFile(path, JSON.stringify({ brand: "Example", domain: "example.com", prompts: ["q"] }));
    const r = await cli("visibility", path);
    expect(r.code).toBe(3);
    expect(r.stderr).toContain("No API key found");
    await writeFile(path, JSON.stringify({ brand: "Example", prompts: ["q"] }));
    expect((await cli("visibility", path)).code).toBe(3);
    expect((await cli("visibility", join(dir, "missing.json"))).code).toBe(3);
    expect((await cli("visibility", path, "--engines", "bing")).code).toBe(3);
  });
});

describe("geocheck logs", () => {
  it("writes a JSON report", async () => {
    const log = join(dir, "access.log");
    await writeFile(log, '203.0.113.9 - - [03/Dec/2026:10:00:00 +0000] "GET /menu HTTP/1.1" 200 1 "-" "Mozilla/5.0 (compatible; ChatGPT-User/1.0)"\n');
    const out = join(dir, "logs.json");
    const r = await cli("logs", log, "--format", "json", "-o", out);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("1 live-answer fetches");
    expect(JSON.parse(await readFile(out, "utf8")).liveAnswerPages[0].path).toBe("/menu");
  });
  it("rejects missing files", async () => {
    expect((await cli("logs", join(dir, "nope.log"))).code).toBe(3);
    expect((await cli("logs")).code).toBe(3);
  });
});

describe("geocheck ga4", () => {
  it("prints the channel regex and the steps", async () => {
    const r = await cli("ga4");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("chatgpt\\.com");
    expect(r.stdout).toContain("Channel groups");
  });
});
