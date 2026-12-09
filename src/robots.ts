import type { BotKind, BotVerdict } from "./types.js";

/** Search, training, and user-triggered fetches have different purposes. */
export const BOTS: [string, BotKind][] = [
  ["Googlebot", "search"], ["Bingbot", "search"],
  ["OAI-SearchBot", "search"], ["PerplexityBot", "search"], ["Claude-SearchBot", "search"],
  ["ChatGPT-User", "user"], ["Claude-User", "user"],
  ["GPTBot", "training"], ["ClaudeBot", "training"], ["Google-Extended", "training"],
  ["CCBot", "training"], ["Applebot-Extended", "training"],
];
export const CLASSIC_SEARCH = new Set(["Googlebot", "Bingbot"]);

interface Rule { type: "allow" | "disallow"; path: string }
interface Group { agents: string[]; rules: Rule[] }
export interface Robots { sitemaps: string[]; groups: Group[]; bots: BotVerdict[] }

function matchingGroups(groups: Group[], bot: string): Group[] {
  const token = bot.toLowerCase();
  // Google's version/wildcard suffixes do not change the product token.
  const agent = (value: string) => value.split(/[/*]/)[0];
  const specific = groups.filter((g) => g.agents.some((a) => a !== "*" && agent(a) === token));
  return specific.length ? specific : groups.filter((g) => g.agents.includes("*"));
}

/** Normalize UTF-8 and percent-encoded unreserved octets, keeping reserved escapes. */
function normalizePath(path: string): string {
  return path.replace(/[^\x00-\x7f]/gu, (c) => encodeURIComponent(c)).replace(/%([\da-f]{2})/gi, (_, hex: string) => {
    const c = String.fromCharCode(parseInt(hex, 16));
    return /[a-z\d._~-]/i.test(c) ? c : `%${hex.toUpperCase()}`;
  });
}

function matchRule(rule: Rule, path: string): number | null {
  // Google also honors patterns that open with a wildcard ("Disallow: */cart/").
  if (!rule.path.startsWith("/") && !rule.path.startsWith("*")) return null;
  const normalized = normalizePath(rule.path);
  const anchored = normalized.endsWith("$");
  const pattern = anchored ? normalized.slice(0, -1) : normalized;
  const expression = pattern.split("*").map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  if (!new RegExp(`^${expression}${anchored ? "$" : ""}`).test(path)) return null;
  return normalized.replace(/%[\dA-F]{2}/g, "x").length;
}

/** URL-specific REP verdict. It describes declared rules, not live bot access. */
export function evaluateRobots(robots: Pick<Robots, "groups">, bot: string, url: string): { allowed: boolean; rule: string | null } {
  const u = new URL(url, "https://example.com");
  if (u.pathname === "/robots.txt") return { allowed: true, rule: null };
  const path = normalizePath(u.pathname + u.search);
  let winner: Rule | undefined;
  let length = -1;
  for (const rule of matchingGroups(robots.groups, bot).flatMap((g) => g.rules)) {
    const specificity = matchRule(rule, path);
    if (specificity !== null && (specificity > length || (specificity === length && rule.type === "allow"))) {
      winner = rule;
      length = specificity;
    }
  }
  return { allowed: winner?.type !== "disallow", rule: winner ? `${winner.type}: ${winner.path}` : null };
}

export function parseRobots(txt: string): Robots {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let cur: Group | null = null;
  let hasRules = false;
  for (const raw of txt.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!cur || hasRules) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
        hasRules = false;
      }
      cur.agents.push(value.toLowerCase());
    } else if (key === "sitemap") {
      sitemaps.push(value);
    } else if ((key === "allow" || key === "disallow") && cur) {
      cur.rules.push({ type: key, path: value });
      hasRules = true;
    }
  }
  const bots = BOTS.map(([name, kind]): BotVerdict => {
    const matched = matchingGroups(groups, name);
    const rules = matched.flatMap((g) => g.rules);
    const root = evaluateRobots({ groups }, name, "/");
    const universalBlock = rules.some((r) => r.type === "disallow" && /^(?:\/\**|\/\*+\$)$/.test(r.path));
    const exception = rules.some((r) => r.type === "allow" && r.path.startsWith("/"));
    const blocked = !root.allowed && universalBlock && !exception;
    // A broad Allow cannot cancel a more specific Disallow. Summaries remain
    // conservative; evaluateRobots is authoritative for an individual URL.
    const partial = !blocked && rules.some((r) => r.type === "disallow" && r.path.startsWith("/") &&
      !rules.some((a) => a.type === "allow" && normalizePath(a.path) === normalizePath(r.path)));
    return { name, kind, status: blocked ? "blocked" : partial ? "partial" : "allowed",
      group: matched.length ? [...new Set(matched.flatMap((g) => g.agents))].join(", ") : "no matching rules" };
  });
  return { sitemaps, groups, bots };
}

export function unknownBots(): BotVerdict[] {
  return BOTS.map(([name, kind]) => ({ name, kind, status: "unknown", group: "robots.txt not read" }));
}
