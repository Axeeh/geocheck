/** What the user typed: a site URL or a folder on disk. Shared by the CLI and the dashboard server. */
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

/** "example.com" -> "https://example.com/", "localhost:3000" -> "http://localhost:3000/". Throws on garbage. */
export function normalizeUrl(input: string): string {
  const trimmed = input.trim();
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `${/^(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(trimmed) ? "http" : "https"}://${trimmed}`;
  const url = new URL(withScheme);
  if (!/^https?:$/.test(url.protocol)) throw new Error(`Only http and https URLs can be audited, got "${input}"`);
  if (!url.hostname || (!url.hostname.includes(".") && !/^(localhost|\[::1\])$/i.test(url.hostname))) {
    throw new Error(`"${input}" does not look like a site address or an existing folder`);
  }
  return url.href;
}

/** Looks like a filesystem path rather than a host name. */
export function isPathLike(input: string): boolean {
  const s = input.trim();
  return /^[a-zA-Z]:[\\/]/.test(s) || s.startsWith("\\\\") || s.startsWith("/") || s.startsWith("./") ||
    s.startsWith("../") || s.startsWith(".\\") || s.startsWith("..\\") || s.startsWith("~") || s.startsWith("file://");
}

export type Target = { kind: "url"; url: string } | { kind: "folder"; dir: string };

/**
 * A folder wins only when it exists, so "example.com" is never mistaken for a
 * relative folder unless one with that exact name is in the working directory
 * and the input was written as a path.
 */
export function resolveTarget(input: string, cwd = process.cwd()): Target {
  const raw = input.trim();
  if (!raw) throw new Error("Type a site address or a folder path.");
  if (isPathLike(raw)) {
    let p = raw.startsWith("file://") ? decodeURIComponent(new URL(raw).pathname.replace(/^\/([a-zA-Z]:)/, "$1")) : raw;
    if (p.startsWith("~")) p = homedir() + p.slice(1);
    const dir = isAbsolute(p) ? p : resolve(cwd, p);
    if (!existsSync(dir)) throw new Error(`The folder "${raw}" does not exist.`);
    const st = statSync(dir);
    if (st.isDirectory()) return { kind: "folder", dir };
    if (st.isFile() && /\.html?$/i.test(dir)) return { kind: "folder", dir: resolve(dir, "..") };
    throw new Error(`"${raw}" is not a folder.`);
  }
  return { kind: "url", url: normalizeUrl(raw) };
}
