import { decode } from "./html.js";
import type { Fetcher } from "./fetch.js";
import { detectBotWall } from "./botwall.js";
import { hreflangFromSitemap } from "./hreflang.js";
import { preferScope } from "./sample.js";
import type { HreflangLink, Hop } from "./types.js";

export function extractLocs(xml: string): { isIndex: boolean; locs: string[] } {
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decode(m[1]));
  return { isIndex: /<sitemapindex/i.test(xml), locs };
}

/**
 * Reads sitemaps and nested sitemap indexes (at most 25 files), those for `scope` first.
 * `complete` is false when files were left out by that limit.
 */
export async function readSitemaps(http: Fetcher, candidates: string[], scope = "/"): Promise<{ read: Hop[]; urls: string[]; alternates: Map<string, HreflangLink[]>; complete: boolean }> {
  const urls = new Set<string>();
  const alternates = new Map<string, HreflangLink[]>();
  const read: Hop[] = [];
  const queue = [...candidates];
  const seen = new Set<string>();
  while (queue.length && seen.size < 25) {
    const sm = queue.shift()!;
    if (seen.has(sm)) continue;
    seen.add(sm);
    const r = await http.get(sm);
    // A bot challenge in place of a sitemap file is not an empty or missing sitemap.
    const blocked = r.error ? null : detectBotWall(r);
    read.push(r.error ? { url: sm, status: r.status, error: r.error } : blocked ? { url: sm, status: r.status, blocked } : { url: sm, status: r.status });
    if (blocked || r.status !== 200) continue;
    const { isIndex, locs } = extractLocs(r.body);
    // Files that look like the requested section are read first; the rest keep their order.
    if (isIndex) queue.push(...preferScope(locs, scope));
    else {
      locs.forEach((l) => urls.add(l));
      for (const [loc, links] of hreflangFromSitemap(r.body, decode)) {
        alternates.set(loc, [...(alternates.get(loc) ?? []), ...links]);
      }
    }
  }
  return { read, urls: [...urls], alternates, complete: !queue.some((sm) => !seen.has(sm)) };
}
