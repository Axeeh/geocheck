/**
 * Who visits a site on behalf of an AI answer engine, and where people come
 * from after reading an AI answer. Shared by `geocheck logs` and `geocheck ga4`.
 *
 * Kinds:
 * - `search`: builds the index an answer engine searches (can make you citable).
 * - `user`: fetches a page while a person is asking a question (a live answer used you).
 * - `training`: collects text to train models (no effect on being cited today).
 * - `mixed`: the operator documents several purposes.
 * - `classic`: classic web search crawlers, listed for comparison.
 */
export type AgentKind = "search" | "user" | "training" | "mixed" | "classic";

export interface AiAgent {
  /** Product token as it appears in the user agent string. */
  name: string;
  operator: string;
  kind: AgentKind;
}

/** Order matters only for readability: tokens do not overlap as substrings. */
export const AI_AGENTS: AiAgent[] = [
  { name: "OAI-SearchBot", operator: "OpenAI", kind: "search" },
  { name: "ChatGPT-User", operator: "OpenAI", kind: "user" },
  { name: "GPTBot", operator: "OpenAI", kind: "training" },
  { name: "PerplexityBot", operator: "Perplexity", kind: "search" },
  { name: "Perplexity-User", operator: "Perplexity", kind: "user" },
  { name: "Claude-SearchBot", operator: "Anthropic", kind: "search" },
  { name: "Claude-User", operator: "Anthropic", kind: "user" },
  { name: "ClaudeBot", operator: "Anthropic", kind: "training" },
  { name: "anthropic-ai", operator: "Anthropic", kind: "training" },
  { name: "MistralAI-User", operator: "Mistral", kind: "user" },
  { name: "DuckAssistBot", operator: "DuckDuckGo", kind: "search" },
  { name: "meta-externalfetcher", operator: "Meta", kind: "user" },
  { name: "meta-externalagent", operator: "Meta", kind: "training" },
  { name: "CCBot", operator: "Common Crawl", kind: "training" },
  { name: "Bytespider", operator: "ByteDance", kind: "training" },
  { name: "cohere-ai", operator: "Cohere", kind: "training" },
  { name: "Amazonbot", operator: "Amazon", kind: "mixed" },
  { name: "Applebot", operator: "Apple", kind: "mixed" },
  { name: "Googlebot", operator: "Google", kind: "classic" },
  { name: "bingbot", operator: "Microsoft", kind: "classic" },
];

const AGENT_PATTERNS = AI_AGENTS.map((agent) => ({
  agent,
  // Token boundaries keep "Applebot" from matching inside other names.
  re: new RegExp(`(?:^|[^a-z0-9-])${agent.name.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")}(?:$|[^a-z0-9-])`, "i"),
}));

/** The agent a user agent string claims to be. A claim, not a verified identity. */
export function classifyUserAgent(ua: string): AiAgent | null {
  for (const { agent, re } of AGENT_PATTERNS) if (re.test(ua)) return agent;
  return null;
}

export interface AiReferrer {
  /** Assistant name shown in reports. */
  source: string;
  /** Hostnames, matched exactly or as a parent domain. */
  hosts: string[];
}

/** Hosts an AI assistant sends visitors from (as referrer or utm_source). */
export const AI_REFERRERS: AiReferrer[] = [
  { source: "ChatGPT", hosts: ["chatgpt.com", "chat.openai.com"] },
  { source: "Perplexity", hosts: ["perplexity.ai"] },
  { source: "Gemini", hosts: ["gemini.google.com", "bard.google.com"] },
  { source: "Copilot", hosts: ["copilot.microsoft.com", "copilot.cloud.microsoft"] },
  { source: "Claude", hosts: ["claude.ai"] },
  { source: "DeepSeek", hosts: ["chat.deepseek.com"] },
  { source: "Meta AI", hosts: ["meta.ai"] },
  { source: "Mistral", hosts: ["chat.mistral.ai"] },
  { source: "Grok", hosts: ["grok.com"] },
  { source: "You.com", hosts: ["you.com"] },
];

function hostMatches(host: string, target: string): boolean {
  return host === target || host.endsWith(`.${target}`);
}

/** The assistant behind a referrer URL or a bare `utm_source` value such as `chatgpt.com`. */
export function classifyReferrer(value: string | null | undefined): string | null {
  if (!value) return null;
  let host = value.trim().toLowerCase();
  try {
    if (/^[a-z][a-z\d+.-]*:\/\//.test(host)) host = new URL(host).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, "").replace(/\/.*$/, "");
  for (const r of AI_REFERRERS) if (r.hosts.some((h) => hostMatches(host, h))) return r.source;
  return null;
}

/**
 * A regular expression for the GA4 "Session source" condition of a custom
 * channel. GA4 regex conditions use RE2 and match the whole value.
 */
export function ga4SourceRegex(): string {
  const hosts = AI_REFERRERS.flatMap((r) => r.hosts).map((h) => h.replace(/\./g, "\\."));
  return `^(.*\\.)?(${hosts.join("|")})$`;
}
