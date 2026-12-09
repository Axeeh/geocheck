/**
 * The data contract between the audit engine, the local dashboard server
 * (`geocheck serve`) and the browser UI in `web/`.
 *
 * Ownership while the dashboard is built:
 *   - this file: the integrator. Change it only by agreement.
 *   - `src/dual-score.ts`, `src/advice.ts`, `src/dashboard/report.ts`: the engine side
 *     (`toDashboardReport` turns an `AuditResult` into a `DashboardReport`).
 *   - `src/server.ts`: HTTP API below, history store, local-folder serving.
 *   - `web/`: the UI. Plain HTML, CSS and ES modules, no build step, no external assets.
 *
 * Every type here is JSON-serializable: the UI receives exactly these shapes.
 */
import type { AuditResult, Severity } from "../types.js";

/** Two independent 0-100 scores. SEO = findable on Google and Bing. GEO = readable, quotable and attributable by AI answer engines. */
export type ScoreKind = "seo" | "geo";

/** Every user-facing string exists in English and Italian. The UI picks one. */
export interface Text {
  en: string;
  it: string;
}

export type Effort = "quick" | "medium" | "large";

/**
 * One pillar of a score (for SEO: crawl, onpage, technical, local; for GEO: access,
 * entity, content, trust, signals). The pillar score is
 *   max(0, round(100 - sum of `penalty` of the open findings that hit this pillar)).
 */
export interface Pillar {
  id: string;
  label: Text;
  /** What the pillar measures, one sentence. */
  description: Text;
  /** Share of the score, 0-1. The weights of one score add up to 1. */
  weight: number;
  /** 0-100. */
  score: number;
  /**
   * false when nothing measured this pillar (no page could be read) or it does not
   * apply (Local on a site that is not a local business). It is then left out of
   * `Score.value` and the other weights are rescaled. Absent means measured.
   */
  measured?: false;
  /** Ids of the findings that cost points here (`Finding.key`). */
  findings: string[];
  /** Rule ids that were evaluated in this pillar and passed. */
  passed: string[];
}

export interface Score {
  kind: ScoreKind;
  /**
   * 0-100. Always equal to round(sum over measured pillars of pillar.score * pillar.weight
   * / sum of their weights), where pillar.score is computed from the formula above. The UI relies on this
   * to recompute the score live when findings are toggled as "fixed". null when no
   * pillar of this score was measured (for example bot protection hid every page and
   * robots.txt): the score is then not measured, never 0.
   */
  value: number | null;
  /** "excellent" >= 90, "good" >= 75, "fair" >= 50, "poor" < 50, "unmeasured" when `value` is null. */
  band: "excellent" | "good" | "fair" | "poor" | "unmeasured";
  pillars: Pillar[];
  /** One sentence summing up the score, e.g. what holds it back most. */
  summary: Text;
}

/** What it costs in one score. A finding can hit SEO, GEO or both. */
export interface Impact {
  pillar: string;
  /** Points removed from the pillar (before weighting). */
  penalty: number;
  /** Points the overall score would gain if only this finding were fixed: penalty * pillar weight (rescaled over the measured pillars), after clamping. Rounded to 0.1. */
  gain: number;
}

/** A rule that fired, merged across pages: one finding per rule id. */
export interface Finding {
  /** Unique within a report: the rule id, e.g. "title-missing" or "ai-bot-blocked:PerplexityBot". */
  key: string;
  /** The rule id without its parameter, e.g. "ai-bot-blocked". Matches docs/checks.md. */
  rule: string;
  severity: Severity;
  /** Original engine category. */
  category: AuditResult["issues"][number]["category"];
  scope: "site" | "page";
  /** Short human title, e.g. "Pages without a meta description". */
  title: Text;
  /** The raw engine messages, one per occurrence (English, measured facts). */
  messages: string[];
  /** Pages or areas where it was measured (paths). Empty for site-wide findings. */
  where: string[];
  /** Why it matters for this kind of visibility. 1-3 sentences. */
  why: Text;
  /** Ordered steps to fix it. */
  how: Text[];
  /** Optional copy-pasteable example (HTML, robots.txt, JSON-LD...). Not translated. */
  snippet?: { language: "html" | "json" | "text" | "xml"; code: string };
  effort: Effort;
  /** Optional reference link (official docs). */
  learnMore?: string;
  impact: Partial<Record<ScoreKind, Impact>>;
}

/** A rule that ran and passed, or could not be measured. Shown as "already good" or "not measured". */
export interface CheckOutcome {
  rule: string;
  title: Text;
  status: "passed" | "not-measured";
  kinds: ScoreKind[];
  pillar: Partial<Record<ScoreKind, string>>;
  /** For not-measured: why. */
  note?: string;
}

export interface PageSummary {
  url: string;
  path: string;
  ok: boolean;
  status: number;
  title: string | null;
  words: number;
  /** Per-page scores, from page-scoped findings only (site-wide findings excluded). Null when the page did not load. */
  seo: number | null;
  geo: number | null;
  /** Finding keys that affect this page. */
  findings: string[];
  inSitemap?: boolean;
  jsonldTypes: string[];
  answerBlocks: number;
  questionHeadings: number;
}

export interface DashboardReport {
  /** Report schema version. */
  version: 1;
  /** Run id, assigned by the server (time-sortable). */
  id: string;
  /** What the user typed: a URL or a local folder path. */
  target: string;
  /** "url" for a site, "folder" for a local folder served by geocheck itself. */
  targetKind: "url" | "folder";
  /** ISO timestamp of the run. */
  createdAt: string;
  durationMs: number;
  scores: Record<ScoreKind, Score>;
  /** Sorted by the largest gain in either score, then severity. */
  findings: Finding[];
  checks: CheckOutcome[];
  pages: PageSummary[];
  /** The full engine output, for evidence panels (bots, robots, sitemap, NAP, coverage...). */
  audit: AuditResult;
  /** Things the user should know about the measurement itself (sample truncated, local mode, PageSpeed skipped...). */
  notes: Text[];
}

/* ------------------------------------------------------------------ */
/* HTTP API served by `geocheck serve` on 127.0.0.1 (default port 4747) */
/* ------------------------------------------------------------------ */

/** POST /api/audits  (Content-Type: application/json) -> 202 StartAuditResponse */
export interface StartAuditRequest {
  /** A URL ("example.com", "http://localhost:3000") or an absolute local folder path ("C:\\sites\\shop", "/home/me/site/dist"). */
  target: string;
  maxPages?: number;
  phonePrefix?: string;
  pageSpeed?: boolean;
}

export interface StartAuditResponse {
  id: string;
}

/**
 * GET /api/audits/:id/events  -> text/event-stream
 *   event: progress   data: ProgressEvent
 *   event: done       data: { id }          (then GET /api/audits/:id)
 *   event: error      data: ApiError
 * A client connecting late first receives every progress event already sent.
 */
export interface ProgressEvent {
  /** Engine message, e.g. "robots.txt", "page 3: https://...". */
  message: string;
  /** Coarse phase for a progress bar. */
  phase: "start" | "home" | "robots" | "sitemap" | "pages" | "canonical" | "pagespeed" | "scoring";
  /** Milliseconds since the run started. */
  t: number;
}

/** GET /api/audits/:id -> 200 DashboardReport | 202 { status: "running" } | 404 ApiError */

/** GET /api/history -> 200 HistoryEntry[] (newest first, max 100). DELETE /api/history/:id -> 204. */
export interface HistoryEntry {
  id: string;
  target: string;
  targetKind: "url" | "folder";
  createdAt: string;
  /** null when that score was not measured. */
  seo: number | null;
  geo: number | null;
  findings: number;
}

/** Any non-2xx answer. */
export interface ApiError {
  error: string;
  /** "unreachable" = the site gave no answer (nothing was checked); "bad-request"; "not-found"; "internal". */
  code: "unreachable" | "bad-request" | "not-found" | "internal";
}
