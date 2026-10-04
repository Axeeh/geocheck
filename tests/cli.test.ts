import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { page } from "./helpers.js";

const exec = promisify(execFile);
let server: Server, url: string, directory: string;
let missingTitle = false;
const cli = async (...args: string[]) => {
  try { return { ...await exec(process.execPath, ["--import", "tsx", fileURLToPath(new URL("../src/cli.ts", import.meta.url)), ...args]), code: 0 }; }
  catch (error) { const e = error as { stdout: string; stderr: string; code: number }; return { stdout: e.stdout, stderr: e.stderr, code: e.code }; }
};
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "geocheck-cli-"));
  server = createServer((req, res) => {
    if (req.url !== "/") { res.writeHead(404); res.end("Not found"); return; }
    res.setHeader("content-type", "text/html");
    res.end(page({ canonical: url, title: missingTitle ? null : "Example test website" }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
});
afterAll(async () => {
  if (server?.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
  if (directory) await rm(directory, { recursive: true, force: true });
});

describe("CLI workflows", () => {
  it("writes standalone HTML and prints a short summary", async () => {
    const output = join(directory, "report.html");
    const r = await cli(url, "--format", "html", "-o", output);
    expect(r.code).toBe(0);
    expect(await readFile(output, "utf8")).toContain("<!doctype html>");
    expect(r.stdout).toContain("Report written to");
  });
  it("fails only on new findings when using a JSON baseline", async () => {
    const baseline = join(directory, "baseline.json");
    expect((await cli(url, "--format", "json", "-o", baseline)).code).toBe(0);
    const unchanged = await cli(url, "--baseline", baseline, "--fail-on-new", "high", "--format", "json");
    expect(unchanged.code).toBe(0);
    expect(JSON.parse(unchanged.stdout).comparison.added).toEqual([]);
    missingTitle = true;
    try {
      const changed = await cli(url, "--baseline", baseline, "--fail-on-new", "high", "--format", "json");
      expect(changed.code).toBe(1);
      expect(JSON.parse(changed.stdout).comparison.added.map((i: { id: string }) => i.id)).toContain("title-missing");
    } finally { missingTitle = false; }
  });
  it("rejects malformed baselines and missing baseline options as usage errors", async () => {
    const path = join(directory, "invalid.json");
    await writeFile(path, "{}");
    expect((await cli(url, "--baseline", path)).code).toBe(3);
    expect((await cli(url, "--fail-on-new", "high")).code).toBe(3);
    expect((await cli(url, "--format", "bad")).code).toBe(3);
  });
  it("rejects cross-site baselines clearly, without crashing", async () => {
    const baseline = join(directory, "other.json");
    await cli(url, "--format", "json", "-o", baseline);
    const json = JSON.parse(await readFile(baseline, "utf8"));
    json.site.start = "https://other.example/";
    await writeFile(baseline, JSON.stringify(json));
    const r = await cli(url, "--baseline", baseline);
    expect(r.code).toBe(3);
    expect(r.stderr).toContain("different origins");
  });
});
