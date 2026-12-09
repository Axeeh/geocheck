/**
 * Which pages to audit when only a sample fits in --max-pages.
 *
 * Sitemaps are usually sorted by section or alphabetically, so their first
 * entries are often one kind of page (tag pages, one product line, another
 * country's catalog). The sample stays under the requested path and takes one
 * URL per section and template in turn. Pure: no network.
 */

/** The path prefix to stay under: "/" for a home page, "/it/it/" for example.com/it/it/. */
export function scopeOf(start: URL): string {
  const path = start.pathname || "/";
  return path.endsWith("/") ? path : path.slice(0, path.lastIndexOf("/") + 1) || "/";
}

export function inScope(url: string, origin: string, scope: string): boolean {
  try {
    const u = new URL(url);
    return u.origin === origin && (scope === "/" || u.pathname.startsWith(scope) || `${u.pathname}/` === scope);
  } catch {
    return false;
  }
}

/**
 * The section and template of a URL: the directories, with any segment that
 * contains a digit (dates, ids) folded together, plus the depth. The last
 * segment, the page's own slug, is left out.
 */
export function templateKey(url: string): string {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return url;
  }
  const segments = path.split("/").filter(Boolean);
  const dirs = segments.slice(0, -1).map((s) => (/\p{N}/u.test(s) ? "{n}" : s.toLowerCase()));
  return `${segments.length}:${dirs.join("/")}`;
}

/** Round-robin over templates in their order of first appearance, keeping each template's own order. */
export function sampleOrder(urls: string[]): string[] {
  const groups = new Map<string, string[]>();
  for (const u of urls) {
    const key = templateKey(u);
    const list = groups.get(key);
    if (list) list.push(u);
    else groups.set(key, [u]);
  }
  let lists = [...groups.values()];
  const out: string[] = [];
  for (let i = 0; lists.length; i++) {
    for (const list of lists) out.push(list[i]);
    // Drop exhausted templates so a long tail of one-page templates stays linear.
    lists = lists.filter((list) => list.length > i + 1);
  }
  return out;
}

/**
 * Nested sitemaps that look like they cover the requested section come first, so the
 * 25-file reading limit is not spent on other sections (`prod-it-IT_1.xml` for /it/it/
 * on a site whose sitemap index starts with other countries). Order is otherwise kept.
 */
export function preferScope(locs: string[], scope: string): string[] {
  const wanted = scope.split("/").filter(Boolean).map((s) => s.toLowerCase());
  if (!wanted.length) return locs;
  const tokens = (u: string): string[] => {
    try {
      return decodeURIComponent(new URL(u).pathname).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    } catch {
      return [];
    }
  };
  const matches = (u: string): boolean => {
    const left = tokens(u);
    return wanted.every((w) => {
      const i = left.indexOf(w);
      if (i < 0) return false;
      left.splice(i, 1);
      return true;
    });
  };
  return [...locs.filter(matches), ...locs.filter((u) => !matches(u))];
}
