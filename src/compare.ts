import type { AuditComparison, AuditResult, Category, Issue } from "./types.js";
import { CATEGORIES } from "./score.js";
import { isBusinessType, isContentPage, llmsMeasured, mismatchedPhones, pathOf, sitemapReadUnavailable } from "./checks.js";
import { callingCode, keepsLeadingZero } from "./html.js";

const key = (issue: Issue) => JSON.stringify([
  issue.id, issue.category, issue.scope, issue.where ?? "",
  // This legacy id is shared by Googlebot and Bingbot, including in 0.1.0 JSON.
  issue.id === "search-bot-blocked" ? issue.message.match(/^(Googlebot|Bingbot)\b/)?.[1] ?? "" : "",
]);
/**
 * Up to 0.4.0, --phone-prefix kept the trunk 0 ("+44" and "020..." gave "+44020...").
 * Reading a baseline number without it tells an engine change from a site fix.
 */
const withoutLegacyTrunk = (phone: string): string => {
  if (!phone.startsWith("+")) return phone;
  const code = callingCode(phone.slice(1));
  return phone[1 + code.length] === "0" && !keepsLeadingZero(code) ? `+${code}${phone.slice(2 + code.length)}` : phone;
};
/** True when today's matching still finds a phone mismatch in a baseline's own numbers. */
const baselinePhoneMismatch = (nap: Partial<AuditResult["site"]["nap"]> | undefined): boolean => {
  if (!Array.isArray(nap?.phonesInLinks) || !Array.isArray(nap?.phonesInJsonLd)) return false;
  return mismatchedPhones({ phonesInLinks: nap.phonesInLinks.map(withoutLegacyTrunk), phonesInJsonLd: nap.phonesInJsonLd.map(withoutLegacyTrunk) }).length > 0;
};
const pagePaths = (result: AuditResult) => new Set(result.pages.filter((p) => p.ok).map((p) => pathOf(p.url)));
const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((v) => b.has(v));

/** Compare stable rule locations, keeping measurement changes out of added/resolved. */
export function compareAudits(before: AuditResult, after: AuditResult): AuditComparison {
  if (new URL(before.site.start).origin !== new URL(after.site.start).origin) {
    throw new Error("Cannot compare audits of different origins.");
  }
  const beforePaths = pagePaths(before);
  const afterPaths = pagePaths(after);
  const parsedAfter = after.pages.filter((p) => p.ok);
  const samePages = sameSet(beforePaths, afterPaths);
  const warnings: string[] = [];
  const comparable = samePages && !before.site.coverage?.truncated && !after.site.coverage?.truncated &&
    before.pages.every((p) => p.ok) && after.pages.every((p) => p.ok);
  if (!comparable) warnings.push("Page coverage differs, is truncated, or includes failed fetches. Absence of a site-wide finding is not a confirmed fix.");
  if (before.site.coverage?.sitemapTruncated || after.site.coverage?.sitemapTruncated) warnings.push("Sitemap status checks were limited; this comparison does not cover every sitemap URL.");
  const observed = (i: Issue): boolean => {
    if (i.id.includes("bot-blocked") || i.id.startsWith("robots-") || i.id.startsWith("user-fetch-restricted:") || i.id.startsWith("ai-training-blocked:")) {
      if (after.site.bots.some((b) => b.status === "unknown")) return false;
    }
    if (i.id.startsWith("canonical-target-") && after.issues.some((j) => j.id === "canonical-target-unverified" && j.where === i.where)) return false;
    // Annotations can come from the sitemap, and return links need the other version to answer.
    if (i.id.startsWith("hreflang-") && (!after.site.hreflang || sitemapReadUnavailable(after.site.sitemap.read))) return false;
    if (/^hreflang-(?:target-|no-return$)/.test(i.id) && after.site.hreflang?.unverified.includes(i.where ?? "")) return false;
    if (i.id.startsWith("pagespeed-") && after.site.pageSpeed?.performance === undefined) return false;
    if (i.id === "llms-txt-missing" && !llmsMeasured(after.site.llmsTxt)) return false;
    // Phone matching improved over versions: if today's matching finds no mismatch in the
    // baseline's own numbers either, the rule changed, not the site.
    if (i.id === "phone-mismatch" && !baselinePhoneMismatch(before.site.nap)) return false;
    if (i.id === "no-author" && !parsedAfter.some((p) => pathOf(p.url) === i.where && p.contentSignals?.article)) return false;
    if (i.id === "citation-url-invalid" && !parsedAfter.some((p) => pathOf(p.url) === i.where && p.contentSignals?.citationLinks)) return false;
    if (i.id === "no-dates" && !parsedAfter.some((p) => isContentPage(p) && p.contentSignals)) return false;
    if (i.id === "same-as-missing" && !parsedAfter.some((p) => p.jsonld.some((j) => isBusinessType(j.type) && j.sameAs !== undefined))) return false;
    if (i.id === "no-structured-content" && !parsedAfter.some((p) => pathOf(p.url) === i.where && isContentPage(p) && p.contentSignals)) return false;
    // Bot protection answering instead of the site measures nothing: never a confirmed fix.
    if (i.id === "home-status" && after.site.home.blocked) return false;
    if (i.id === "duplicate-host" && after.site.redirects?.alt.some((h) => h.blocked)) return false;
    if (i.id.startsWith("robots-") && after.site.robots.blocked) return false;
    if ((i.id === "http-not-https" || i.id === "redirect-chain") && after.site.redirects?.http.some((h) => h.blocked)) return false;
    if (i.id.startsWith("sitemap-") && (after.site.sitemapStatus.some((s) => s.status === 0 || s.blocked) || after.site.coverage?.sitemapTruncated || sitemapReadUnavailable(after.site.sitemap.read))) return false;
    return i.scope === "page" ? afterPaths.has(i.where ?? "") : comparable;
  };
  // Several findings can share a rule and location (e.g. Googlebot and Bingbot).
  // Match equal measurements first, then compare the remaining occurrences.
  const remaining = [...before.issues];
  const pending: Issue[] = [];
  const added: Issue[] = [];
  const unchanged: Issue[] = [];
  const changed: AuditComparison["changed"] = [];
  for (const i of after.issues) {
    const index = remaining.findIndex((old) => key(old) === key(i) && old.message === i.message && old.severity === i.severity);
    if (index < 0) pending.push(i);
    else { remaining.splice(index, 1); unchanged.push(i); }
  }
  for (const i of pending) {
    const index = remaining.findIndex((old) => key(old) === key(i));
    if (index < 0) added.push(i);
    else changed.push({ before: remaining.splice(index, 1)[0], after: i });
  }
  const disappeared = remaining;
  return {
    before: { url: before.site.start, date: before.site.date }, after: { url: after.site.start, date: after.site.date },
    scoreDelta: { overall: after.score.overall - before.score.overall,
      // A category measured on only one side has no delta.
      categories: Object.fromEntries(CATEGORIES.map((c) => {
        const a = after.score.categories[c], b = before.score.categories[c];
        return [c, a === null || b === null ? null : a - b];
      })) as Record<Category, number | null> },
    added, resolved: disappeared.filter(observed), unverified: disappeared.filter((i) => !observed(i)), unchanged, changed, warnings,
  };
}

/** Validate JSON baselines before network work or comparison. Old 0.1.0 reports work too. */
export function readBaseline(value: unknown): AuditResult {
  const fail = (): never => { throw new Error("Baseline must be a geocheck JSON audit report (--format json)."); };
  if (!value || typeof value !== "object") return fail();
  const r = value as AuditResult;
  if (!r.site || !r.score || !Array.isArray(r.pages) || !Array.isArray(r.issues)) return fail();
  try { if (!/^https?:$/.test(new URL(r.site.start).protocol)) return fail(); } catch { return fail(); }
  if (typeof r.site.date !== "string" || !r.site.sitemap || !Array.isArray(r.site.sitemap.read) || !Array.isArray(r.site.sitemapStatus) ||
    !r.site.llmsTxt || typeof r.site.llmsTxt.status !== "number" || !Array.isArray(r.site.bots)) return fail();
  const score = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
  if (!score(r.score.overall) || !r.score.categories || !CATEGORIES.every((c) => r.score.categories[c] === null || score(r.score.categories[c]))) return fail();
  if (!r.pages.every((p) => p && typeof p.url === "string" && typeof p.ok === "boolean" && typeof p.status === "number")) return fail();
  if (!r.issues.every((i) => i && typeof i.id === "string" && typeof i.message === "string" &&
    ["high", "medium", "low", "info"].includes(i.severity) && CATEGORIES.includes(i.category) &&
    ["page", "site"].includes(i.scope) && (i.where === undefined || typeof i.where === "string"))) return fail();
  if (!r.site.bots.every((b) => b && ["allowed", "partial", "blocked", "unknown"].includes(b.status)) ||
    !r.site.sitemap.read.every((s) => s && typeof s.status === "number") ||
    !r.site.sitemapStatus.every((s) => s && typeof s.status === "number")) return fail();
  return r;
}
