import { findCommand } from "./cli-engines.js";
import { engineKey, ENGINES } from "./engines.js";
import type { EngineId } from "./types.js";

/** Whether an engine can be asked from this machine: a key for an API engine, the command on PATH for a CLI one. */
export function engineReady(engine: EngineId): boolean {
  const spec = ENGINES[engine];
  return spec.kind === "cli" ? Boolean(findCommand(spec.command!)) : Boolean(engineKey(engine));
}

/** What an engine that is not ready needs, for an error message. */
export function engineMissing(engine: EngineId): string {
  const spec = ENGINES[engine];
  return spec.kind === "cli" ? `the ${spec.command} CLI is not installed or not on PATH` : `no API key, set ${spec.envKeys.join(" or ")}`;
}
