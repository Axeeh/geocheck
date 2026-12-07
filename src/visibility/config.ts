import type { EngineId, VisibilityConfig } from "./types.js";

export const ENGINE_IDS: EngineId[] = ["openai", "perplexity", "gemini", "anthropic", "codex", "claude-code"];
/** Engines that need an API key and are used by default when it is set. */
export const API_ENGINE_IDS: EngineId[] = ["openai", "perplexity", "gemini", "anthropic"];
/** Engines that run a signed-in CLI on the subscription: used only when asked for. */
export const CLI_ENGINE_IDS: EngineId[] = ["codex", "claude-code"];

function strings(value: unknown, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || !v.trim())) throw new Error(`"${field}" must be a list of non-empty strings.`);
  return (value as string[]).map((v) => v.trim());
}

/** Bare host, lowercased, without scheme, path or "www.". */
export function normalizeDomain(value: string): string {
  let host = value.trim().toLowerCase();
  if (/^[a-z][a-z\d+.-]*:\/\//.test(host)) host = new URL(host).hostname;
  host = host.replace(/\/.*$/, "").replace(/^www\./, "");
  if (!/^[a-z\d-]+(\.[a-z\d-]+)+$/.test(host)) throw new Error(`"${value}" is not a domain like example.com.`);
  return host;
}

/** Validate a parsed JSON config. Throws a readable error for the CLI. */
export function readVisibilityConfig(raw: unknown): VisibilityConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("The config must be a JSON object.");
  const o = raw as Record<string, unknown>;
  if (typeof o.brand !== "string" || !o.brand.trim()) throw new Error(`"brand" is required: the business name as customers say it.`);
  if (typeof o.domain !== "string") throw new Error(`"domain" is required, e.g. "example.com".`);
  const prompts = strings(o.prompts, "prompts");
  if (!prompts.length) throw new Error(`"prompts" needs at least one question a customer would ask.`);
  if (new Set(prompts).size !== prompts.length) throw new Error(`"prompts" has duplicates.`);
  const competitors = o.competitors === undefined ? [] : o.competitors;
  if (!Array.isArray(competitors)) throw new Error(`"competitors" must be a list.`);
  const location = o.location;
  if (location !== undefined && (typeof location !== "object" || location === null || Array.isArray(location))) throw new Error(`"location" must be an object.`);
  const loc = location as Record<string, unknown> | undefined;
  for (const key of ["country", "region", "city", "timezone"]) {
    if (loc?.[key] !== undefined && typeof loc[key] !== "string") throw new Error(`"location.${key}" must be a string.`);
  }
  if (loc?.country !== undefined && !/^[A-Za-z]{2}$/.test(loc.country as string)) throw new Error(`"location.country" must be a two-letter code such as "IT".`);
  const models = o.models === undefined ? {} : o.models;
  if (typeof models !== "object" || models === null || Array.isArray(models)) throw new Error(`"models" must be an object such as {"openai": "<model id>"}.`);
  for (const [key, value] of Object.entries(models)) {
    if (!ENGINE_IDS.includes(key as EngineId)) throw new Error(`"models.${key}" is not an engine. Engines: ${ENGINE_IDS.join(", ")}.`);
    if (typeof value !== "string" || !value.trim()) throw new Error(`"models.${key}" must be a model id.`);
  }
  return {
    brand: o.brand.trim(),
    aliases: strings(o.aliases, "aliases"),
    domain: normalizeDomain(o.domain),
    competitors: competitors.map((c, i) => {
      if (!c || typeof c !== "object" || typeof (c as Record<string, unknown>).name !== "string") throw new Error(`"competitors[${i}]" needs a "name".`);
      const r = c as Record<string, unknown>;
      return {
        name: (r.name as string).trim(),
        aliases: strings(r.aliases, `competitors[${i}].aliases`),
        ...(typeof r.domain === "string" ? { domain: normalizeDomain(r.domain) } : {}),
      };
    }),
    ...(loc ? { location: { ...(loc as object), ...(loc.country ? { country: (loc.country as string).toUpperCase() } : {}) } } : {}),
    prompts,
    models: models as VisibilityConfig["models"],
  };
}

/** A starting point printed by `geocheck visibility --init`. */
export const EXAMPLE_CONFIG: VisibilityConfig = {
  brand: "Example Bakery",
  aliases: ["Example Bakery Riverside"],
  domain: "example.com",
  competitors: [
    { name: "Other Bakery", domain: "other-bakery.example" },
    { name: "Corner Bread Co" },
  ],
  location: { country: "US", region: "Oregon", city: "Riverside", timezone: "America/Los_Angeles" },
  prompts: [
    "best bakery in Riverside",
    "where can I buy sourdough bread in Riverside",
    "bakery open on Sunday near Riverside",
    "gluten free bakery Riverside",
    "who makes birthday cakes to order in Riverside",
  ],
};
