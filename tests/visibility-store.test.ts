import { mkdtemp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openVisibilityStore, recordFilename, VisibilityStoreError } from "../src/visibility/store.js";
import type { OpenVisibilityStoreOptions } from "../src/visibility/store.js";
import type { EngineFingerprint, StoredVisibilityRecord, VisibilityManifest, VisibilityStore } from "../src/visibility/types.js";

const createdAt = "2026-12-08T09:00:00.000Z";
const updatedAt = "2026-12-08T10:00:00.000Z";
const codex: EngineFingerprint = {
  id: "codex", kind: "cli", requestedModel: "example-codex", locationMode: "prompt_only", cliVersion: "1.0.0",
};
const claude: EngineFingerprint = {
  id: "claude-code", kind: "cli", requestedModel: "example-claude", locationMode: "prompt_only", cliVersion: "2.0.0",
};
const expected: VisibilityManifest = {
  schemaVersion: 1, panelHash: "example-panel-hash", panelVersion: "example-v1", runs: 2, engines: [codex],
};
const pending = { engine: "codex", promptId: "discovery", run: 1, state: "pending", updatedAt } as const;
const completed: StoredVisibilityRecord = {
  ...pending, state: "completed", answer: {
    text: "Try Example Bakery.", model: "example-model-a", actualModel: "example-model-a",
    citations: [{ url: "https://bakery.example/menu", title: "Menu" }], sources: [], httpCalls: 1,
  },
};

function filesystemError(code: string): Error {
  return Object.assign(new Error(`Simulated rename failure (${code})`), { code });
}

describe("visibility store", () => {
  let temporary: string;
  let dir: string;
  let recordsDir: string;
  let manifestPath: string;
  let lockPath: string;
  const stores: VisibilityStore[] = [];

  beforeEach(async () => {
    temporary = await mkdtemp(join(tmpdir(), "geocheck-visibility-"));
    dir = join(temporary, "results");
    recordsDir = join(dir, "records");
    manifestPath = join(dir, "manifest.json");
    lockPath = join(dir, ".lock");
  });

  afterEach(async () => {
    try {
      await Promise.all(stores.splice(0).map((store) => store.close()));
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  });

  async function openStore(manifest = expected, options: OpenVisibilityStoreOptions = {}) {
    const store = await openVisibilityStore(dir, manifest, { now: () => new Date(createdAt), ...options });
    stores.push(store);
    return store;
  }

  async function diskManifest(): Promise<VisibilityManifest> {
    return JSON.parse(await readFile(manifestPath, "utf8"));
  }

  it("round-trips the manifest and all four record states", async () => {
    const store = await openStore();
    expect(store.dir).toBe(dir);
    expect(await diskManifest()).toEqual({ ...expected, createdAt, updatedAt: createdAt });
    expect(await store.list()).toEqual([]);
    expect(await store.read(pending)).toBeUndefined();

    const records: StoredVisibilityRecord[] = [
      pending,
      { ...pending, run: 2, state: "rate_limited", error: "Try later", retryAt: "2026-12-08T11:00:00Z" },
      { ...completed, promptId: "brand" },
      { ...pending, promptId: "control", state: "error", error: "Provider unavailable" },
    ];
    for (const record of records) {
      await store.write(record);
      expect(await store.read(record)).toEqual(record);
      expect(JSON.parse(await readFile(join(recordsDir, recordFilename(record)), "utf8"))).toEqual(record);
    }

    const order = records.map(recordFilename).sort();
    expect((await store.list()).map(recordFilename)).toEqual(order);
    expect((await readdir(recordsDir)).sort()).toEqual(order);
    const sample = await store.read(pending);
    if (sample) sample.promptId = "changed by caller";
    expect(await store.read(pending)).toEqual(pending);
    await store.close();

    const resumed = await openStore();
    expect(resumed.manifest).toEqual(await diskManifest());
    expect(resumed.manifest.engines).toEqual([{
      ...codex, actualModel: "example-model-a", actualModels: ["example-model-a"],
    }]);
    expect(await resumed.list()).toEqual(await store.list());
  });

  it("serializes concurrent writes and records model drift once in first-seen order", async () => {
    let manifestWrites = 0;
    const store = await openStore(expected, {
      renameImpl: async (oldPath, newPath) => {
        if (newPath === manifestPath) manifestWrites++;
        await rename(oldPath, newPath);
      },
    });
    const drift = { ...completed, answer: { ...completed.answer, actualModel: "example-model-b" } };
    const noReportedModel = { ...completed, promptId: "unreported", answer: { ...completed.answer, actualModel: undefined } };
    const writes = [
      store.write(pending), store.write(completed), store.write(drift),
      store.write({ ...completed, run: 2 }), store.write(noReportedModel),
    ];
    await Promise.all([...writes, store.close(), store.close()]);

    expect(await store.read(pending)).toEqual(drift);
    expect(await diskManifest()).toEqual({ ...expected, createdAt, updatedAt: createdAt, engines: [{
      ...codex, actualModel: "example-model-a", actualModels: ["example-model-a", "example-model-b"],
    }] });
    expect(manifestWrites).toBe(3);
    await expect(store.write(pending)).rejects.toThrow(VisibilityStoreError);

    const resumed = await openStore();
    await store.close();
    expect(await readFile(lockPath, "utf8")).toContain(String(process.pid));
    expect(resumed.manifest).toEqual(await diskManifest());
  });

  it("reports exclusive lock metadata and leaves the existing lock in place", async () => {
    const store = await openStore();
    const contents = await readFile(lockPath, "utf8");
    expect(JSON.parse(contents)).toEqual({ pid: process.pid, hostname: hostname(), startedAt: createdAt });
    const opening = openVisibilityStore(dir, expected);
    await expect(opening).rejects.toThrow(VisibilityStoreError);
    await expect(opening).rejects.toThrow(lockPath);
    await expect(opening).rejects.toThrow(`PID ${process.pid}`);
    await expect(opening).rejects.toThrow(`hostname ${JSON.stringify(hostname())}`);
    await expect(opening).rejects.toThrow(`startedAt ${JSON.stringify(createdAt)}`);
    await expect(opening).rejects.toThrow("Confirm the writer exited before removing .lock manually.");
    expect(await readFile(lockPath, "utf8")).toBe(contents);
    await store.close();
    expect(await openStore()).toBeDefined();
  });

  it("reports a lock even if its owner metadata is unreadable", async () => {
    await mkdir(dir);
    await writeFile(lockPath, "{broken");
    await expect(openStore()).rejects.toThrow("Confirm the writer exited before removing .lock manually.");
    expect(await readFile(lockPath, "utf8")).toBe("{broken");
  });

  it("releases the lock when initializing its metadata fails", async () => {
    await expect(openStore(expected, { now: () => new Date(NaN) })).rejects.toThrow(RangeError);
    await expect(readFile(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await openStore()).toBeDefined();
  });

  it("merges a new engine, preserves the panel version and skips an identical manifest write", async () => {
    const first = await openStore();
    await first.write(completed);
    await first.close();

    const next = await openStore({ ...expected, panelVersion: "example-v2", engines: [claude] }, {
      now: () => new Date(updatedAt),
    });
    expect(next.manifest).toEqual({ ...expected, createdAt, updatedAt, engines: [{
      ...codex, actualModel: "example-model-a", actualModels: ["example-model-a"],
    }, claude] });
    expect(await diskManifest()).toEqual(next.manifest);
    expect(await next.read(completed)).toEqual(completed);
    await next.close();

    const resumed = await openStore({ ...expected, engines: [claude, codex] }, {
      renameImpl: async () => { throw new Error("Unexpected file replacement"); },
    });
    expect(resumed.manifest).toEqual(next.manifest);
  });

  it.each<[string, VisibilityManifest]>([
    ["panelHash", { ...expected, panelHash: "different-panel" }],
    ["runs", { ...expected, runs: 3 }],
    ["kind", { ...expected, engines: [{ ...codex, kind: "api" }] }],
    ["requestedModel", { ...expected, engines: [{ ...codex, requestedModel: "different-model" }] }],
    ["locationMode", { ...expected, engines: [{ ...codex, locationMode: "api" }] }],
    ["cliVersion", { ...expected, engines: [{ ...codex, cliVersion: "1.1.0" }] }],
  ])("rejects a resume %s mismatch and releases the lock", async (field, incompatible) => {
    await (await openStore()).close();
    const opening = openStore(incompatible);
    await expect(opening).rejects.toThrow(VisibilityStoreError);
    await expect(opening).rejects.toThrow(`${field} mismatch`);
    expect((await openStore()).manifest.engines).toEqual([codex]);
  });

  it.each([
    ["malformed JSON", "{broken"],
    ["unsupported schema", JSON.stringify({ ...expected, schemaVersion: 2 })],
    ["invalid panel hash", JSON.stringify({ ...expected, panelHash: 1 })],
    ["invalid runs", JSON.stringify({ ...expected, runs: 1.5 })],
    ["invalid fingerprint", JSON.stringify({ ...expected, engines: [{ ...codex, locationMode: "unknown" }] })],
    ["duplicate engines", JSON.stringify({ ...expected, engines: [codex, codex] })],
  ])("rejects manifest %s and releases the lock", async (_label, contents) => {
    await mkdir(dir);
    await writeFile(manifestPath, contents);
    await expect(openStore()).rejects.toThrow(VisibilityStoreError);
    expect(await readFile(manifestPath, "utf8")).toBe(contents);
    await expect(readFile(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.each([
    ["malformed JSON", "{broken", "Invalid JSON"],
    ["invalid state", JSON.stringify({ ...pending, state: "unknown" }), "Invalid visibility record"],
    ["invalid engine", JSON.stringify({ ...pending, engine: "unrecognized" }), "Invalid visibility record"],
    ["invalid run", JSON.stringify({ ...pending, run: 0 }), "Invalid visibility record"],
    ["invalid timestamp", JSON.stringify({ ...pending, updatedAt: "2026-02-30T00:00:00Z" }), "Invalid visibility record"],
    ["incomplete completed record", JSON.stringify({ ...pending, state: "completed" }), "Invalid visibility record"],
    ["malformed citations", JSON.stringify({ ...completed, answer: { ...completed.answer, citations: [null] } }), "Invalid visibility record"],
    ["missing rate limit error", JSON.stringify({ ...pending, state: "rate_limited" }), "Invalid visibility record"],
    ["invalid retry timestamp", JSON.stringify({ ...pending, state: "rate_limited", error: "Busy", retryAt: "later" }), "Invalid visibility record"],
    ["missing error message", JSON.stringify({ ...pending, state: "error" }), "Invalid visibility record"],
    ["mismatched embedded key", JSON.stringify({ ...pending, promptId: "another" }), "filename/key mismatch"],
  ])("rejects record %s before persisting a manifest merge", async (_label, contents, errorMessage) => {
    const store = await openStore();
    await store.close();
    await writeFile(join(recordsDir, recordFilename(pending)), contents);
    const opening = openStore({ ...expected, engines: [claude] });
    await expect(opening).rejects.toThrow(VisibilityStoreError);
    await expect(opening).rejects.toThrow(errorMessage);
    expect((await diskManifest()).engines).toEqual([codex]);
    await expect(readFile(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects invalid writes before changing an existing record", async () => {
    const store = await openStore();
    await store.write(pending);
    await expect(store.write({ ...pending, updatedAt: "yesterday" })).rejects.toThrow(VisibilityStoreError);
    expect(await store.read(pending)).toEqual(pending);
    expect(await readdir(recordsDir)).toEqual([recordFilename(pending)]);
    await store.write(completed);
    expect(await store.read(pending)).toEqual(completed);
  });

  it("rejects orphaned records before creating a manifest and ignores stray temp files", async () => {
    await mkdir(recordsDir, { recursive: true });
    const path = join(recordsDir, recordFilename(pending));
    await writeFile(path, JSON.stringify(pending));
    await expect(openStore()).rejects.toThrow("orphaned records without manifest.json");
    await expect(readFile(manifestPath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(lockPath)).rejects.toMatchObject({ code: "ENOENT" });

    await rename(path, join(recordsDir, ".tmp-leftover.json"));
    const store = await openStore();
    expect(await store.list()).toEqual([]);
    await writeFile(join(recordsDir, ".tmp-crash"), "partial");
    await store.close();
    expect(await (await openStore()).list()).toEqual([]);
  });

  it("uses stable and safe filenames for path-like, reserved and Unicode prompt IDs", async () => {
    const store = await openStore();
    const promptIds = ["../escape", "..", "a/b", "a\\b", "CON", "NUL", "LPT1.", "é", "e\u0301", "東京🦊".repeat(500)];
    const names = new Set<string>();
    for (const promptId of promptIds) {
      const record = { ...pending, promptId };
      const name = recordFilename(record);
      expect(name).toMatch(/^[a-f0-9]{64}\.json$/);
      expect(name).toBe(recordFilename({ run: 1, promptId, engine: "codex" }));
      names.add(name);
      await store.write(record);
      expect(await store.read(record)).toEqual(record);
    }
    expect(names.size).toBe(promptIds.length);
    expect(names.has(recordFilename({ ...pending, promptId: "CON", run: 2 }))).toBe(false);
    expect(names.has(recordFilename({ ...pending, promptId: "CON", engine: "claude-code" }))).toBe(false);
    expect((await readdir(recordsDir)).sort()).toEqual([...names].sort());
  });

  it("leaves the previous record intact and removes temp files when an atomic replacement fails", async () => {
    let fail = false;
    let failedAttempts = 0;
    const store = await openStore(expected, { renameImpl: async (oldPath, newPath) => {
      if (fail && basename(newPath) === recordFilename(pending)) {
        failedAttempts++;
        throw filesystemError("EACCES");
      }
      await rename(oldPath, newPath);
    } });
    await store.write(pending);
    const path = join(recordsDir, recordFilename(pending));
    const previous = await readFile(path, "utf8");

    fail = true;
    await expect(store.write(completed)).rejects.toMatchObject({ code: "EACCES" });
    expect(failedAttempts).toBe(5);
    expect(await store.read(pending)).toEqual(pending);
    expect(await readFile(path, "utf8")).toBe(previous);
    expect(await readdir(recordsDir)).toEqual([recordFilename(pending)]);
    expect((await diskManifest()).engines).toEqual([codex]);

    fail = false;
    await store.write(completed);
    expect(await store.read(pending)).toEqual(completed);
  });

  it("retries transient Windows sharing failures on the same temp file", async () => {
    const seen: string[] = [];
    const store = await openStore(expected, { renameImpl: async (oldPath, newPath) => {
      if (newPath === join(recordsDir, recordFilename(pending))) {
        seen.push(oldPath);
        if (seen.length === 1) throw filesystemError("EPERM");
        if (seen.length === 2) throw filesystemError("EBUSY");
      }
      await rename(oldPath, newPath);
    } });
    await store.write(pending);
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(1);
    expect(await store.read(pending)).toEqual(pending);
    expect(await readdir(recordsDir)).toEqual([recordFilename(pending)]);
  });

  it("recovers a committed record's model after a failed manifest replacement", async () => {
    let fail = false;
    const store = await openStore(expected, { renameImpl: async (oldPath, newPath) => {
      if (fail && newPath === manifestPath) throw filesystemError("EIO");
      await rename(oldPath, newPath);
    } });
    fail = true;
    await expect(store.write(completed)).rejects.toMatchObject({ code: "EIO" });
    expect(await store.read(completed)).toEqual(completed);
    expect((await diskManifest()).engines).toEqual([codex]);
    expect((await readdir(dir)).sort()).toEqual([".lock", "manifest.json", "records"]);
    await store.close();

    const resumed = await openStore();
    expect(await resumed.read(completed)).toEqual(completed);
    expect((await diskManifest()).engines).toEqual([{
      ...codex, actualModel: "example-model-a", actualModels: ["example-model-a"],
    }]);
  });

  it("rejects records predating their engine fingerprint, out-of-range runs, blank completed answers, and supports remove()", async () => {
    const store = await openStore();
    await expect(store.write({
      ...completed,
      engine: "claude-code",
    })).rejects.toThrow(/not registered in manifest/);
    await expect(store.write({
      ...completed,
      run: 3,
    })).rejects.toThrow(/exceeds manifest runs/);
    await expect(store.write({
      ...completed,
      answer: { ...completed.answer, text: "   " },
    })).rejects.toThrow(VisibilityStoreError);

    // remove() cleanly removes a pending record
    const pendingRec: StoredVisibilityRecord = { engine: "codex", promptId: "p2", run: 1, state: "pending", updatedAt: "2026-12-08T12:00:00.000Z" };
    await store.write(pendingRec);
    expect(await store.read(pendingRec)).toEqual(pendingRec);
    await store.remove(pendingRec);
    expect(await store.read(pendingRec)).toBeUndefined();
    await store.close();

    // Plant a stray record for claude-code (not in original manifest) and attempt to resume adding claude-code
    const stray: StoredVisibilityRecord = {
      engine: "claude-code",
      promptId: "p1",
      run: 1,
      state: "completed",
      answer: { text: "stale", citations: [], sources: [], model: "old-model" },
      updatedAt: "2026-12-08T11:00:00.000Z",
    };
    await writeFile(join(recordsDir, recordFilename(stray)), JSON.stringify(stray));
    await expect(openStore({ ...expected, engines: [codex, claude] })).rejects.toThrow(/absent from manifest/);
  });
});
