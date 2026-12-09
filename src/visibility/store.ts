import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, unlink } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ENGINE_IDS } from "./config.js";
import type {
  EngineFingerprint, StoredVisibilityRecord, VisibilityJobKey, VisibilityManifest, VisibilityStore,
} from "./types.js";

export class VisibilityStoreError extends Error {}

export interface OpenVisibilityStoreOptions {
  now?: () => Date;
  renameImpl?: (oldPath: string, newPath: string) => Promise<void>;
}

const engineIds = new Set<string>(ENGINE_IDS);
const locationModes = new Set(["api", "prompt_only", "api_default_us"]);
const fingerprintFields = ["kind", "requestedModel", "locationMode", "cliVersion"] as const;
const sharingErrors = new Set(["EPERM", "EACCES", "EBUSY"]);

export function recordFilename(key: VisibilityJobKey): string {
  const tuple = JSON.stringify([key.engine, key.promptId, key.run]);
  return `${createHash("sha256").update(tuple).digest("hex")}.json`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return false;
  const match = /^((?:\d{4}|[+-]\d{6})-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return false;
  const midnight = new Date(`${match[1]}T00:00:00.000Z`);
  return Number.isFinite(midnight.getTime()) && midnight.toISOString().startsWith(`${match[1]}T`);
}

function isPositiveInteger(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isEngineId(value: unknown): boolean {
  return typeof value === "string" && engineIds.has(value);
}

function isModel(value: unknown): boolean {
  return typeof value === "string" && value.length > 0;
}

function isFingerprint(value: unknown): value is EngineFingerprint {
  return isObject(value) && isEngineId(value.id) && (value.kind === "api" || value.kind === "cli") &&
    isModel(value.requestedModel) && typeof value.locationMode === "string" && locationModes.has(value.locationMode) &&
    (value.cliVersion === undefined || typeof value.cliVersion === "string") &&
    (value.actualModel === undefined || isModel(value.actualModel)) &&
    (value.actualModels === undefined || (Array.isArray(value.actualModels) && [...value.actualModels].every(isModel)));
}

function validateManifest(value: unknown, label: string): asserts value is VisibilityManifest {
  if (!isObject(value) || value.schemaVersion !== 1 || typeof value.panelHash !== "string" ||
      !isPositiveInteger(value.runs) || (value.panelVersion !== undefined && typeof value.panelVersion !== "string") ||
      (value.createdAt !== undefined && !isTimestamp(value.createdAt)) ||
      (value.updatedAt !== undefined && !isTimestamp(value.updatedAt))) {
    throw new VisibilityStoreError(`Invalid visibility manifest at ${label}.`);
  }
  if (!Array.isArray(value.engines) || ![...value.engines].every(isFingerprint) ||
      new Set(value.engines.map((engine) => engine.id)).size !== value.engines.length) {
    throw new VisibilityStoreError(`Invalid engines in visibility manifest at ${label}.`);
  }
}

function isSource(value: unknown): boolean {
  return isObject(value) && typeof value.url === "string" &&
    (value.title === undefined || typeof value.title === "string");
}

function isAnswer(value: unknown): boolean {
  return isObject(value) && typeof value.text === "string" && value.text.trim().length > 0 && typeof value.model === "string" &&
    Array.isArray(value.citations) && [...value.citations].every(isSource) &&
    Array.isArray(value.sources) && [...value.sources].every(isSource) &&
    (value.actualModel === undefined || isModel(value.actualModel)) &&
    (value.httpCalls === undefined || value.httpCalls === 0 || isPositiveInteger(value.httpCalls));
}

function isStoredRecord(value: unknown): value is StoredVisibilityRecord {
  if (!isObject(value) || !isEngineId(value.engine) || typeof value.promptId !== "string" ||
      value.promptId.length === 0 || !isPositiveInteger(value.run) || !isTimestamp(value.updatedAt)) return false;

  switch (value.state) {
    case "pending": return true;
    case "rate_limited":
      return typeof value.error === "string" && (value.retryAt === undefined || isTimestamp(value.retryAt));
    case "completed": return isAnswer(value.answer);
    case "error": return typeof value.error === "string";
    default: return false;
  }
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

function parseJson(contents: string, path: string): unknown {
  try {
    return JSON.parse(contents);
  } catch (error) {
    throw new VisibilityStoreError(`Invalid JSON in visibility store file ${path}.`, { cause: error });
  }
}

async function removeLock(lockPath: string): Promise<void> {
  try {
    await unlink(lockPath);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
}

async function lockConflict(lockPath: string): Promise<VisibilityStoreError> {
  const details: string[] = [];
  try {
    const metadata: unknown = JSON.parse(await readFile(lockPath, "utf8"));
    if (isObject(metadata)) {
      if (isPositiveInteger(metadata.pid)) details.push(`PID ${metadata.pid}`);
      if (typeof metadata.hostname === "string") details.push(`hostname ${JSON.stringify(metadata.hostname)}`);
      if (typeof metadata.startedAt === "string") details.push(`startedAt ${JSON.stringify(metadata.startedAt)}`);
    }
  } catch {
    // The writer may still be creating the lock or its metadata may be unreadable.
  }
  const owner = details.length ? ` (${details.join(", ")})` : "";
  return new VisibilityStoreError(
    `Visibility store is locked at ${lockPath}${owner}. Confirm the writer exited before removing .lock manually.`,
  );
}

async function syncDirectory(path: string): Promise<void> {
  try {
    const handle = await open(path, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // The rename is already committed. Directory fsync is unavailable on some filesystems.
  }
}

async function atomicWrite(
  path: string, value: unknown, renameImpl: NonNullable<OpenVisibilityStoreOptions["renameImpl"]>,
): Promise<void> {
  const folder = dirname(path);
  const tmp = join(folder, `.tmp-${process.pid}-${randomBytes(12).toString("hex")}`);
  const handle = await open(tmp, "wx");
  try {
    try {
      await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    for (let attempt = 0; ; attempt++) {
      try {
        await renameImpl(tmp, path);
        break;
      } catch (error) {
        if (attempt === 4 || !sharingErrors.has(errorCode(error) ?? "")) throw error;
        await delay(10 * 2 ** attempt);
      }
    }
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
  await syncDirectory(folder);
}

async function readManifest(path: string): Promise<VisibilityManifest | undefined> {
  let contents: string;
  try {
    contents = await readFile(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
  const value = parseJson(contents, path);
  validateManifest(value, path);
  return value;
}

function mergeEngines(existing: VisibilityManifest, expected: VisibilityManifest, path: string) {
  for (const field of ["panelHash", "runs"] as const) {
    if (existing[field] !== expected[field]) {
      throw new VisibilityStoreError(`Manifest ${field} mismatch at ${path}: stored ${existing[field]}, requested ${expected[field]}.`);
    }
  }
  const added: EngineFingerprint[] = [];
  for (const engine of expected.engines) {
    const previous = existing.engines.find(({ id }) => id === engine.id);
    if (!previous) {
      added.push(engine);
      continue;
    }
    for (const field of fingerprintFields) {
      if (previous[field] !== engine[field]) {
        throw new VisibilityStoreError(
          `Manifest ${engine.id} ${field} mismatch at ${path}: stored ${previous[field]}, requested ${engine[field]}.`,
        );
      }
    }
  }
  return added.length ? [...existing.engines, ...added] : existing.engines;
}

function observeModel(engines: readonly EngineFingerprint[], record: StoredVisibilityRecord): readonly EngineFingerprint[] {
  if (record.state !== "completed" || record.answer.actualModel === undefined) return engines;
  const model = record.answer.actualModel;
  const engine = engines.find(({ id }) => id === record.engine);
  if (!engine) return engines;

  const actualModel = engine.actualModel ?? engine.actualModels?.[0] ?? model;
  if (actualModel === engine.actualModel && engine.actualModels?.[0] === actualModel && engine.actualModels.includes(model)) {
    return engines;
  }
  const actualModels = [...new Set([actualModel, ...(engine.actualModels ?? []), model])];
  return engines.map((entry) => entry === engine ? { ...entry, actualModel, actualModels } : entry);
}

export async function openVisibilityStore(
  dir: string, expected: VisibilityManifest, options: OpenVisibilityStoreOptions = {},
): Promise<VisibilityStore> {
  const now = options.now ?? (() => new Date());
  const renameImpl = options.renameImpl ?? rename;
  const root = resolve(dir);
  const lockPath = join(root, ".lock");
  const manifestPath = join(root, "manifest.json");
  const recordsDir = join(root, "records");
  await mkdir(recordsDir, { recursive: true });
  const lock = await open(lockPath, "wx").catch(async (error: unknown) => {
    if (errorCode(error) === "EEXIST") throw await lockConflict(lockPath);
    throw error;
  });

  try {
    try {
      await lock.writeFile(JSON.stringify({ pid: process.pid, hostname: hostname(), startedAt: now().toISOString() }), "utf8");
      await lock.sync();
    } finally {
      await lock.close();
    }

    validateManifest(expected, "the expected store settings");
    const requested = structuredClone(expected);
    const existing = await readManifest(manifestPath);
    const existingEngineIds = new Set(existing?.engines.map(({ id }) => id) ?? []);
    let engines = existing ? mergeEngines(existing, requested, manifestPath) : requested.engines;
    const files = (await readdir(recordsDir, { withFileTypes: true }))
      .filter(({ name }) => /\.json$/i.test(name) && !name.startsWith(".tmp-"));
    if (!existing && files.length) {
      throw new VisibilityStoreError(`Visibility store at ${root} has orphaned records without manifest.json.`);
    }

    const records = new Map<string, StoredVisibilityRecord>();
    for (const file of files) {
      const { name } = file;
      const path = join(recordsDir, name);
      if (!file.isFile()) throw new VisibilityStoreError(`Invalid visibility record file at ${path}.`);
      const record = parseJson(await readFile(path, "utf8"), path);
      if (!isStoredRecord(record)) throw new VisibilityStoreError(`Invalid visibility record at ${path}.`);
      if (recordFilename(record) !== name) throw new VisibilityStoreError(`Visibility record filename/key mismatch at ${path}.`);
      if (!existingEngineIds.has(record.engine)) {
        throw new VisibilityStoreError(`Visibility record at ${path} references engine "${record.engine}" absent from manifest.json.`);
      }
      if (existing && record.run > existing.runs) {
        throw new VisibilityStoreError(`Visibility record at ${path} has run ${record.run}, exceeding manifest runs (${existing.runs}).`);
      }
      records.set(name, record);
    }

    // Recover observations if a record was committed before its manifest update.
    const chronological = [...records.keys()].sort().map((name) => records.get(name)!)
      .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
    for (const record of chronological) engines = observeModel(engines, record);

    let manifest = existing ?? requested;
    if (!existing || engines !== existing.engines) {
      const updatedAt = now().toISOString();
      manifest = { ...manifest, engines, createdAt: existing ? existing.createdAt : updatedAt, updatedAt };
      await atomicWrite(manifestPath, manifest, renameImpl);
    }

    let writes = Promise.resolve();
    let closing: Promise<void> | undefined;
    let pendingManifest: VisibilityManifest | undefined;
    const persistModelChanges = async () => {
      if (!pendingManifest) return;
      await atomicWrite(manifestPath, pendingManifest, renameImpl);
      manifest = pendingManifest;
      pendingManifest = undefined;
    };

    return {
      dir: root,
      get manifest() { return structuredClone(manifest); },
      async read(key) {
        return structuredClone(records.get(recordFilename(key)));
      },
      async list() {
        return [...records.keys()].sort().map((name) => structuredClone(records.get(name)!));
      },
      async write(record) {
        if (closing) throw new VisibilityStoreError(`Visibility store at ${root} is closed.`);
        if (!isStoredRecord(record)) throw new VisibilityStoreError(`Invalid visibility record for store at ${root}.`);
        if (!manifest.engines.some(({ id }) => id === record.engine)) {
          throw new VisibilityStoreError(`Engine "${record.engine}" is not registered in manifest at ${manifestPath}.`);
        }
        if (record.run > manifest.runs) {
          throw new VisibilityStoreError(`Record run ${record.run} exceeds manifest runs (${manifest.runs}) at ${manifestPath}.`);
        }
        const snapshot = structuredClone(record);
        const name = recordFilename(snapshot);
        // A single queue orders same-key replacements, model observations and lock release.
        const write = writes.then(async () => {
          await persistModelChanges();
          await atomicWrite(join(recordsDir, name), snapshot, renameImpl);
          records.set(name, snapshot);
          const observed = observeModel(manifest.engines, snapshot);
          if (observed !== manifest.engines) {
            pendingManifest = { ...manifest, engines: observed, updatedAt: now().toISOString() };
            await persistModelChanges();
          }
        });
        writes = write.catch(() => {});
        await write;
      },
      async remove(key) {
        if (closing) throw new VisibilityStoreError(`Visibility store at ${root} is closed.`);
        const name = recordFilename(key);
        const removal = writes.then(async () => {
          await persistModelChanges();
          try {
            await unlink(join(recordsDir, name));
          } catch (error) {
            if (errorCode(error) !== "ENOENT") throw error;
          }
          records.delete(name);
        });
        writes = removal.catch(() => {});
        await removal;
      },
      close() {
        closing ??= writes.then(() => removeLock(lockPath));
        return closing;
      },
    };
  } catch (error) {
    await removeLock(lockPath).catch(() => {});
    throw error;
  }
}
