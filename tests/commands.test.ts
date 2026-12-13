import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { link, lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeAnswer, summarize } from "../src/visibility/analyze.js";
import { readVisibilityConfig } from "../src/visibility/config.js";
import { labelQueue } from "../src/visibility/labels.js";
import type { AnswerRecord, VisibilityReport } from "../src/visibility/types.js";

const exec = promisify(execFile);
// No provider keys reach the CLI in tests: nothing here may call a paid API.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(OPENAI|PERPLEXITY|GEMINI|GOOGLE|ANTHROPIC)_API_KEY$/i.test(k)));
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
    expect((await cli("visibility", path, "--retry-errors")).code).toBe(3);
    expect((await cli("visibility", path, "--max-calls", "0")).code).toBe(3);
  });
  it("supports typed panels, global fields, --dir and --max-calls in --dry-run and blocks discovery leaks", async () => {
    const typedPath = join(dir, "typed.json");
    await writeFile(typedPath, JSON.stringify({
      brand: "Bäckerei Müller",
      domain: "bäckerei-müller.example",
      domains: ["muller.example"],
      language: "de-DE",
      panelVersion: "v1",
      prompts: [
        { id: "d1", text: "beste Bäckerei in München", kind: "discovery" },
        { id: "b1", text: "Was weißt du über Bäckerei Müller?", kind: "brand" },
      ],
    }));
    const plan = await cli("visibility", typedPath, "--dry-run", "--dir", join(dir, "store"), "--max-calls", "5", "--retry-errors");
    expect(plan.code).toBe(0);
    expect(plan.stdout).toContain("Panel hash:");
    expect(plan.stdout).toContain("version v1");
    expect(plan.stdout).toContain("language de-DE");
    expect(plan.stdout).toContain("[location: api_default_us]");
    expect(plan.stdout).toContain("Call cap: at most 5 provider call(s)");
    expect(plan.stdout).toContain("Store directory:");

    const leakyPath = join(dir, "leaky.json");
    await writeFile(leakyPath, JSON.stringify({
      brand: "Bäckerei Müller",
      domain: "bäckerei-müller.example",
      prompts: [{ id: "d1", text: "ist Backerei Muller gut?", kind: "discovery" }],
    }));
    const leaked = await cli("visibility", leakyPath, "--dry-run");
    expect(leaked.code).toBe(3);
    expect(leaked.stderr).toContain('Discovery prompt "d1"');

    // --output cannot target store internals (manifest.json, .lock, records/*), including via aliases/junctions/streams
    const storeDir = join(dir, "protected-store");
    const externalRecords = join(dir, "external-records");
    await mkdir(storeDir, { recursive: true });
    await mkdir(externalRecords, { recursive: true });
    const badOutputs = [
      join(storeDir, "manifest.json"),
      join(storeDir, ".lock"),
      join(storeDir, "records", "report.json"),
    ];
    if (process.platform === "win32") {
      badOutputs.push(`\\\\?\\${join(storeDir, "manifest.json")}`);
      badOutputs.push(`${join(storeDir, "manifest.json")}::$DATA`);
      const junctionDir = join(dir, "store-junction");
      await symlink(storeDir, junctionDir, "junction");
      badOutputs.push(join(junctionDir, "manifest.json"));
      await symlink(externalRecords, join(storeDir, "records"), "junction");
      badOutputs.push(join(externalRecords, "outside.json"));
    } else {
      const linkDir = join(dir, "store-link");
      await symlink(storeDir, linkDir, "dir");
      badOutputs.push(join(linkDir, "manifest.json"));
      await symlink(externalRecords, join(storeDir, "records"), "dir");
      badOutputs.push(join(externalRecords, "outside.json"));
    }
    for (const badOut of badOutputs) {
      const blocked = await cli("visibility", typedPath, "--dry-run", "--dir", storeDir, "-o", badOut);
      expect(blocked.code).toBe(3);
      expect(blocked.stderr).toContain("cannot overwrite visibility store internals");
    }
  });
});

describe("geocheck label and eval", () => {
  const config = { brand: "Corner", domain: "corner.example", competitors: [{ name: "Other Bakery" }], prompts: ["best bakery", "right angle"] };
  /** Runs the CLI with lines piped on stdin. */
  const typed = (input: string, ...args: string[]) => new Promise<{ code: number | null; stdout: string }>((done) => {
    const child = execFile(process.execPath, ["--import", "tsx", fileURLToPath(new URL("../src/cli.ts", import.meta.url)), ...args], { env }, (_e, stdout) => done({ code: child.exitCode, stdout }));
    child.stdin!.end(input);
  });
  it("labels piped answers, resumes, evaluates and tries another config", async () => {
    const answers = ["Go to Corner.", "A corner of 90 degrees."];
    const parsed = readVisibilityConfig(config);
    const results = answers.map((text, i): AnswerRecord => ({
      prompt: config.prompts[i], engine: "codex", model: "m", run: 1, ok: true, text, citations: [], sources: [],
      analysis: analyzeAnswer({ text, citations: [], sources: [] }, parsed),
    }));
    const report = {
      tool: "geocheck", kind: "visibility", version: "0.4.0", createdAt: "2026-12-01T10:00:00.000Z", brand: "Corner", domain: "corner.example",
      runs: 1, engines: [{ id: "codex", model: "m" }], prompts: config.prompts, results, summary: summarize(results, parsed, ["codex"]),
    };
    const path = join(dir, "measured.json");
    const labels = join(dir, "measured.labels.json");
    await writeFile(path, JSON.stringify({ id: "x", source: "run", report })); // as the dashboard stores it

    expect((await cli("eval", path)).stderr).toContain("Labels file not found");
    const firstIsBrand = labelQueue(report as unknown as VisibilityReport)[0].answer.text === answers[0];
    const [one, two] = firstIsBrand ? ["y\n0\n", "n\n0\n"] : ["n\n0\n", "y\n0\n"];
    const first = await typed(one, "label", path);
    expect(first).toMatchObject({ code: 0 });
    expect(first.stdout).toContain("1 answers labelled, 1 left");
    expect((await typed(two, "label", path)).stdout).toContain("1 answers labelled, 0 left");

    const result = await cli("eval", path, "--format", "json");
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ kind: "visibility-eval", channels: [{ channel: "cli", brand: { truePositives: 1, falsePositives: 1 } }] });
    const configPath = join(dir, "better.json");
    await writeFile(configPath, JSON.stringify({ ...config, brand: "Go to Corner" }));
    expect((await cli("eval", path, "--config", configPath)).stdout).toContain("agrees with every label");

    const before = await readFile(labels, "utf8");
    expect((await cli("eval", path, "-o", labels)).code).toBe(3);
    expect((await cli("label", path, "--labels", path)).code).toBe(3);
    // A second name of the labels file is still the labels file.
    const alias = join(dir, "alias.json");
    await link(labels, alias);
    expect((await cli("eval", path, "-o", alias)).code).toBe(3);
    expect(await readFile(labels, "utf8")).toBe(before);
  }, 30_000);
  it("never writes over the report and keeps labels added by someone else meanwhile", async () => {
    const parsed = readVisibilityConfig({ ...config, competitors: [] });
    const engines = ["codex", "claude-code"] as const;
    const results = engines.map((engine): AnswerRecord => ({
      prompt: "best bakery", engine, model: "m", run: 1, ok: true, text: "Corner.", citations: [], sources: [],
      analysis: analyzeAnswer({ text: "Corner.", citations: [], sources: [] }, parsed),
    }));
    const report = JSON.stringify({
      tool: "geocheck", kind: "visibility", version: "0.4.0", createdAt: "2026-12-01T10:00:00.000Z", brand: "Corner", domain: "corner.example",
      runs: 1, engines: engines.map((id) => ({ id, model: "m" })), prompts: ["best bakery"], results, summary: summarize(results, parsed, [...engines]),
    });
    const path = join(dir, "notes.json.tmp");
    const labels = join(dir, "notes.json");
    await writeFile(path, report);

    // Both sessions read the empty file before either of them writes.
    const open = (engine: string) => {
      const child = spawn(process.execPath, ["--import", "tsx", fileURLToPath(new URL("../src/cli.ts", import.meta.url)), "label", path, "--labels", labels, "--engines", engine], { env });
      const ready = new Promise<void>((done) => { let out = ""; child.stdout.on("data", (d) => { out += d; if (out.includes("Does it name")) done(); }); });
      const closed = new Promise<number | null>((done) => child.on("close", done));
      return { child, ready, closed };
    };
    const [a, b] = engines.map(open);
    await Promise.all([a.ready, b.ready]);
    a.child.stdin.end("y\n");
    expect(await a.closed).toBe(0);
    b.child.stdin.end("n\n");
    expect(await b.closed).toBe(0);

    const saved = JSON.parse(await readFile(labels, "utf8")) as { labels: { engine: string; mentioned: boolean }[] };
    expect(Object.fromEntries(saved.labels.map((l) => [l.engine, l.mentioned]))).toEqual({ codex: true, "claude-code": false });
    expect(await readFile(path, "utf8")).toBe(report);
    expect((await cli("label", path, "--labels", join(dir, "missing", "labels.json"))).code).toBe(3);
    expect((await readdir(dir)).filter((f) => f.startsWith("notes."))).toEqual(["notes.json", "notes.json.tmp"]);
  }, 30_000);
  it("follows a link to a file that does not exist yet, and stops cleanly when it cannot save", async () => {
    const parsed = readVisibilityConfig({ ...config, competitors: [] });
    const results: AnswerRecord[] = [{
      prompt: "best bakery", engine: "codex", model: "m", run: 1, ok: true, text: "Corner.", citations: [], sources: [],
      analysis: analyzeAnswer({ text: "Corner.", citations: [], sources: [] }, parsed),
    }];
    const report = {
      tool: "geocheck", kind: "visibility", version: "0.4.0", createdAt: "2026-12-01T10:00:00.000Z", brand: "Corner", domain: "corner.example",
      runs: 1, engines: [{ id: "codex", model: "m" }], prompts: ["best bakery"], results, summary: summarize(results, parsed, ["codex"]),
    };
    const path = join(dir, "linked.json");
    await writeFile(path, JSON.stringify(report));
    const real = join(dir, "real.labels.json"), alias = join(dir, "link.labels.json");
    // Windows allows symbolic links only to administrators and in developer mode.
    const linked = await symlink(real, alias, "file").then(() => true, () => false);
    if (linked) {
      expect((await typed("y\n", "label", path, "--labels", alias)).code).toBe(0);
      expect((await lstat(alias)).isSymbolicLink()).toBe(true);
      expect(JSON.parse(await readFile(real, "utf8")).labels).toHaveLength(1);
    }
    // The link is relative and is reached through a linked folder: ".." is that of the real folder.
    const december = join(dir, "measurements", "december"), latest = join(dir, "latest");
    await mkdir(december, { recursive: true });
    await symlink(december, latest, "junction");
    if (linked) {
      await symlink(join("..", "labels.json"), join(december, "labels.json"), "file");
      const rival = readVisibilityConfig(config);
      await writeFile(path, JSON.stringify({ ...report, summary: summarize(results, rival, ["codex"]) }));
      expect((await typed("y\n1\n", "label", path, "--labels", join(latest, "labels.json"))).code).toBe(0);
      expect(JSON.parse(await readFile(join(dir, "measurements", "labels.json"), "utf8")).labels).toMatchObject([{ mentioned: true, competitors: { "Other Bakery": true } }]);
      expect((await cli("eval", path, "--labels", join(latest, "labels.json"))).code).toBe(0);
      // Windows would open this one, next to the linked folder.
      const other = join(dir, "labels.json");
      await writeFile(other, "mine");
      expect((await cli("eval", path, "--labels", join(latest, "labels.json"))).code).toBe(0);
      for (const output of [join(latest, "labels.json"), join(december, "labels.json"), join(dir, "measurements", "labels.json")]) {
        const refused = await cli("eval", path, "--labels", join(latest, "labels.json"), "-o", output);
        expect(refused.code).toBe(3);
        expect(refused.stderr).toContain("would overwrite");
      }
      expect(JSON.parse(await readFile(join(dir, "measurements", "labels.json"), "utf8")).kind).toBe("visibility-labels");
      // "latest/.." is the parent of the real folder on POSIX, and the folder of the link on Windows.
      expect((await cli("eval", path, "--labels", join(latest, "labels.json"), "-o", `${latest}/../result.txt`)).code).toBe(0);
      expect(await readdir(process.platform === "win32" ? dir : join(dir, "measurements"))).toContain("result.txt");
      expect(await readFile(other, "utf8")).toBe("mine");
      await rm(other);
      expect(await readdir(dir)).not.toContain("labels.json");
      expect((await lstat(join(december, "labels.json"))).isSymbolicLink()).toBe(true);
    }
    const locked = join(dir, "locked.labels.json");
    await writeFile(`${locked}.lock`, "0");
    const stopped = await cli("label", path, "--labels", locked, "--template");
    expect(stopped.code).toBe(3);
    expect(stopped.stderr).toContain("delete it");
    expect(stopped.stderr).not.toContain("    at ");

    const edited = join(dir, "edited.json");
    await writeFile(edited, JSON.stringify({ ...report, results: [{ ...results[0], run: "1\n<b>" }] }));
    expect((await cli("eval", edited)).stderr).toContain("damaged or was edited");
  }, 30_000);
  it("rejects wrong usage", async () => {
    expect((await cli("label")).code).toBe(3);
    expect((await cli("label", join(dir, "missing.json"))).code).toBe(3);
    expect((await cli("eval", join(dir, "missing.json"))).code).toBe(3);
    expect((await cli("label", "--help")).stdout).toContain("--template");
    expect((await cli("eval", "--help")).stdout).toContain("--config");
  }, 30_000);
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
