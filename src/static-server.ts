/**
 * Minimal static file server bound to loopback, used to audit a folder on disk
 * (a build output, a hand-written site) as if it were deployed.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize, relative, resolve, sep } from "node:path";

export const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".pdf": "application/pdf",
};

/**
 * Maps a URL path to a file inside root, or null. Tries the exact file, then
 * "<path>/index.html", then "<path>.html" (clean URLs). Never leaves root.
 */
export function resolveStaticFile(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0].split("#")[0]);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const base = resolve(root);
  const candidate = resolve(base, "." + normalize("/" + decoded));
  const rel = relative(base, candidate);
  if (rel.startsWith("..") || rel.includes(`..${sep}`) || resolve(base, rel) !== candidate) return null;
  const tries = [candidate, join(candidate, "index.html"), candidate.replace(/[\\/]$/, "") + ".html"];
  for (const t of tries) {
    if (relative(base, t).startsWith("..")) continue;
    try {
      if (existsSync(t) && statSync(t).isFile()) return t;
    } catch {
      /* unreadable: try the next form */
    }
  }
  return null;
}

/** Serves `root` on 127.0.0.1 and a random free port. */
export async function serveFolder(root: string): Promise<{ origin: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { allow: "GET, HEAD" }).end();
      return;
    }
    const file = resolveStaticFile(root, req.url ?? "/");
    if (!file) {
      const notFound = resolveStaticFile(root, "/404.html");
      res.writeHead(404, { "content-type": MIME[".html"] });
      if (notFound && req.method === "GET") createReadStream(notFound).pipe(res);
      else res.end("<!doctype html><title>Not found</title><h1>Not found</h1>");
      return;
    }
    // A directory requested without its trailing slash: redirect like real hosts do, so relative links resolve.
    const path = (req.url ?? "/").split("?")[0];
    if (/[\\/]index\.html$/.test(file) && !path.endsWith("/") && !/index\.html$/.test(path)) {
      res.writeHead(301, { location: path + "/" }).end();
      return;
    }
    res.writeHead(200, { "content-type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream" });
    if (req.method === "HEAD") res.end();
    else createReadStream(file).pipe(res);
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => ok());
  });
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((ok) => {
      server.closeAllConnections?.();
      server.close(() => ok());
    }),
  };
}
