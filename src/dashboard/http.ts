/** HTTP pieces shared by the audit and the visibility APIs of `geocheck serve`. */
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiError } from "./contract.js";

/** Time-sortable, URL-safe run id: 20261204-101500-a1b2. */
export function newRunId(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `${stamp}-${randomBytes(2).toString("hex")}`;
}

export const ID_RE = /^\d{8}-\d{6}-[0-9a-f]{4}$/;

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(data);
}

export function sendError(res: ServerResponse, status: number, code: ApiError["code"], error: string): void {
  sendJson(res, status, { error, code } satisfies ApiError);
}

/** Sends 415 and returns false unless the request declares a JSON body. */
export function requireJson(req: IncomingMessage, res: ServerResponse): boolean {
  if (/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return true;
  sendError(res, 415, "bad-request", "Send the request as application/json.");
  return false;
}

/** Reads a request body, refusing more than `max` bytes. */
export function readBody(req: IncomingMessage, max: number): Promise<string> {
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      // Drain the rest without keeping it, so the error answer still reaches the client.
      if (size > max) { chunks.length = 0; fail(new Error("Request body too large.")); return; }
      chunks.push(c);
    });
    req.on("end", () => ok(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });
}

/** A run in progress (or just finished) that browsers can follow with server-sent events. */
export interface LiveRun<E> {
  id: string;
  status: "running" | "done" | "error";
  events: E[];
  listeners: Set<ServerResponse>;
  error?: ApiError;
}

const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

export function emitEvent(run: LiveRun<unknown>, event: string, data: unknown): void {
  const text = frame(event, data);
  for (const res of run.listeners) res.write(text);
}

/** Streams a run: first the events already sent, then the live ones. Without a run, only `done`. */
export function streamRun(res: ServerResponse, id: string, run: LiveRun<unknown> | undefined): void {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  res.write("retry: 3000\n\n");
  if (!run) { res.end(frame("done", { id })); return; }
  for (const ev of run.events) res.write(frame("progress", ev));
  if (run.status === "done") { res.end(frame("done", { id })); return; }
  if (run.status === "error") { res.end(frame("error", run.error)); return; }
  run.listeners.add(res);
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  res.on("close", () => { clearInterval(ping); run.listeners.delete(res); });
}
