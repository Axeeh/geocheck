import { createHash } from "node:crypto";
import { matchesBrand, normalizeDomain } from "./analyze.js";
import type { EngineId, PanelPrompt, PromptKind, ResolvedPrompt, VisibilityConfig, VisibilityLocation } from "./types.js";

export { normalizeDomain };

export const ENGINE_IDS: EngineId[] = ["openai", "perplexity", "gemini", "anthropic", "codex", "claude-code"];
/** Engines that need an API key and are used by default when it is set. */
export const API_ENGINE_IDS: EngineId[] = ["openai", "perplexity", "gemini", "anthropic"];
/** Engines that run a signed-in CLI on the subscription: used only when asked for. */
export const CLI_ENGINE_IDS: EngineId[] = ["codex", "claude-code"];
export const PROMPT_KINDS: PromptKind[] = ["discovery", "control", "brand"];

const NUMERIC_OFFSET_TZ = /^(?:[+-]\d|(?:utc|gmt)[+-]\d)/i;

const codePointCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function strings(value: unknown, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || !v.trim())) {
    throw new Error(`"${field}" must be a list of non-empty strings.`);
  }
  return (value as string[]).map((v) => v.trim());
}

/** Validate and canonicalize a BCP-47 language tag (e.g. "en-us" -> "en-US"). */
export function normalizeLanguage(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    throw new Error(`"language" must be a valid BCP-47 language tag such as "en-US" or "ja-JP".`);
  }
  try {
    const canonical = Intl.getCanonicalLocales(trimmed)[0];
    if (!canonical) throw new Error("empty");
    return canonical;
  } catch {
    throw new Error(`"language" must be a valid BCP-47 language tag such as "en-US" or "ja-JP", got "${value}".`);
  }
}

/** Validate a named IANA time zone via Intl.DateTimeFormat, rejecting numeric offsets. */
export function validateTimezone(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed) || NUMERIC_OFFSET_TZ.test(trimmed)) {
    throw new Error(`"location.timezone" must be a named IANA time zone such as "Europe/Rome", got "${value}".`);
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: trimmed });
  } catch {
    throw new Error(`"location.timezone" is not a valid IANA time zone: "${value}".`);
  }
  return trimmed;
}

function normalizeExtraDomains(raw: unknown, primary: string | undefined, field: string): string[] {
  const list = strings(raw, field).map(normalizeDomain);
  const seen = new Set<string>(primary ? [primary] : []);
  const out: string[] = [];
  for (const d of list) {
    if (!seen.has(d)) {
      seen.add(d);
      out.push(d);
    }
  }
  return out;
}

function parseLocation(raw: unknown): VisibilityLocation | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`"location" must be an object.`);
  }
  const loc = raw as Record<string, unknown>;
  const out: VisibilityLocation = {};
  for (const key of ["country", "region", "city", "timezone"] as const) {
    if (loc[key] === undefined) continue;
    if (typeof loc[key] !== "string" || !loc[key].trim()) {
      throw new Error(`"location.${key}" must be a non-empty string.`);
    }
    const trimmed = loc[key].trim();
    if (key === "country") {
      if (!/^[A-Za-z]{2}$/.test(trimmed)) throw new Error(`"location.country" must be a two-letter code such as "IT".`);
      out.country = trimmed.toUpperCase();
    } else if (key === "timezone") {
      out.timezone = validateTimezone(trimmed);
    } else {
      out[key] = trimmed;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function parsePrompts(raw: unknown): { prompts: string[]; panel?: PanelPrompt[] } {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`"prompts" needs at least one question a customer would ask.`);
  }
  const allStrings = raw.every((item) => typeof item === "string");
  const allObjects = raw.every((item) => typeof item === "object" && item !== null && !Array.isArray(item));
  if (!allStrings && !allObjects) {
    throw new Error(`"prompts" must be either a list of strings or a list of { id, text, kind } objects, not a mix.`);
  }
  if (allStrings) {
    const prompts = strings(raw, "prompts");
    if (new Set(prompts).size !== prompts.length) throw new Error(`"prompts" has duplicates.`);
    return { prompts };
  }
  const panel: PanelPrompt[] = [];
  const seenIds = new Set<string>();
  const seenTexts = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i] as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id.trim()) {
      throw new Error(`"prompts[${i}].id" must be a non-empty string.`);
    }
    if (typeof r.text !== "string" || !r.text.trim()) {
      throw new Error(`"prompts[${i}].text" must be a non-empty string.`);
    }
    if (typeof r.kind !== "string" || !PROMPT_KINDS.includes(r.kind as PromptKind)) {
      throw new Error(`"prompts[${i}].kind" must be one of ${PROMPT_KINDS.join(", ")}.`);
    }
    const id = r.id.trim();
    const text = r.text.trim();
    if (seenIds.has(id)) throw new Error(`Duplicate prompt id "${id}" in "prompts".`);
    if (seenTexts.has(text)) throw new Error(`"prompts" has duplicates.`);
    seenIds.add(id);
    seenTexts.add(text);
    panel.push({ id, text, kind: r.kind as PromptKind });
  }
  return { prompts: panel.map((p) => p.text), panel };
}

/** Deterministic ID for a legacy string prompt derived from its exact validated text. */
export function legacyPromptId(text: string): string {
  return `legacy-${createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16)}`;
}

/**
 * Resolve and validate the effective prompt panel for a VisibilityConfig (works for both
 * JSON-loaded and direct library-constructed configs). Enforces typed `panel` consistency
 * and the discovery anti-leak guard while preserving legacy `string[]` behavior.
 */
export function resolvePanel(config: VisibilityConfig): ResolvedPrompt[] {
  if (!Array.isArray(config.prompts) || !config.prompts.length) {
    throw new Error(`"prompts" needs at least one question a customer would ask.`);
  }
  const texts = config.prompts.map((p) => {
    if (typeof p !== "string" || !p.trim()) throw new Error(`"prompts" must be a list of non-empty strings.`);
    return p.trim();
  });
  if (new Set(texts).size !== texts.length) throw new Error(`"prompts" has duplicates.`);

  if (!config.panel) {
    return texts.map((text) => ({ id: legacyPromptId(text), text, kind: "legacy" as const }));
  }

  if (config.panel.length !== texts.length) {
    throw new Error(`"panel" length (${config.panel.length}) does not match "prompts" length (${texts.length}).`);
  }
  const seenIds = new Set<string>();
  const resolved: ResolvedPrompt[] = config.panel.map((entry, i) => {
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    const text = typeof entry.text === "string" ? entry.text.trim() : "";
    if (!id) throw new Error(`"panel[${i}].id" must be a non-empty string.`);
    if (seenIds.has(id)) throw new Error(`Duplicate prompt id "${id}" in "panel".`);
    if (!PROMPT_KINDS.includes(entry.kind)) throw new Error(`"panel[${i}].kind" must be one of ${PROMPT_KINDS.join(", ")}.`);
    if (text !== texts[i]) {
      throw new Error(`"panel[${i}].text" does not match "prompts[${i}]". Update or remove "panel" when replacing "prompts".`);
    }
    seenIds.add(id);
    return { id, text, kind: entry.kind };
  });

  // Anti-leak guard applies to typed discovery prompts across both CLI/JSON and direct library callers.
  for (const p of resolved) {
    if (p.kind === "discovery" && matchesBrand(p.text, config)) {
      throw new Error(
        `Discovery prompt "${p.id}" mentions the target brand, an alias or a brand domain ("${p.text}"). Remove the brand from discovery prompts or set kind to "brand".`,
      );
    }
  }
  return resolved;
}

/**
 * Produce one canonical VisibilityConfig for hashing, request construction, analysis
 * and reporting so direct library callers and JSON configs behave identically.
 */
export function normalizeVisibilityConfig(config: VisibilityConfig): VisibilityConfig {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("The config must be an object.");
  }
  if (typeof config.brand !== "string" || !config.brand.trim()) {
    throw new Error(`"brand" is required: the business name as customers say it.`);
  }
  if (typeof config.domain !== "string") {
    throw new Error(`"domain" is required, e.g. "example.com".`);
  }
  const brand = config.brand.trim();
  const aliases = strings(config.aliases, "aliases");
  const domain = normalizeDomain(config.domain);
  const extraDomains = normalizeExtraDomains(config.domains, domain, "domains");
  const language = config.language === undefined ? undefined : (
    typeof config.language === "string"
      ? normalizeLanguage(config.language)
      : (() => { throw new Error(`"language" must be a BCP-47 string such as "en-US".`); })()
  );
  const panelVersion = config.panelVersion === undefined ? undefined : (
    typeof config.panelVersion === "string" && config.panelVersion.trim()
      ? config.panelVersion.trim()
      : (() => { throw new Error(`"panelVersion" must be a non-empty string.`); })()
  );
  const competitorsRaw = config.competitors === undefined ? [] : config.competitors;
  if (!Array.isArray(competitorsRaw)) throw new Error(`"competitors" must be a list.`);
  const competitors = competitorsRaw.map((c, i) => {
    if (!c || typeof c !== "object" || Array.isArray(c) || typeof c.name !== "string" || !c.name.trim()) {
      throw new Error(`"competitors[${i}]" needs a non-empty "name".`);
    }
    const compDomain = c.domain === undefined ? undefined : (
      typeof c.domain === "string"
        ? normalizeDomain(c.domain)
        : (() => { throw new Error(`"competitors[${i}].domain" must be a string.`); })()
    );
    const compDomains = normalizeExtraDomains(c.domains, compDomain, `competitors[${i}].domains`);
    return {
      name: c.name.trim(),
      aliases: strings(c.aliases, `competitors[${i}].aliases`),
      ...(compDomain ? { domain: compDomain } : {}),
      ...(compDomains.length ? { domains: compDomains } : {}),
    };
  });
  const location = parseLocation(config.location);
  const models = config.models === undefined ? {} : config.models;
  if (typeof models !== "object" || models === null || Array.isArray(models)) {
    throw new Error(`"models" must be an object such as {"openai": "<model id>"}.`);
  }
  for (const [key, value] of Object.entries(models)) {
    if (!ENGINE_IDS.includes(key as EngineId)) throw new Error(`"models.${key}" is not an engine. Engines: ${ENGINE_IDS.join(", ")}.`);
    if (typeof value !== "string" || !value.trim()) throw new Error(`"models.${key}" must be a model id.`);
  }

  const candidate: VisibilityConfig = {
    brand,
    aliases,
    domain,
    ...(extraDomains.length ? { domains: extraDomains } : {}),
    competitors,
    ...(language ? { language } : {}),
    ...(location ? { location } : {}),
    prompts: config.prompts,
    ...(config.panel ? { panel: config.panel } : {}),
    ...(panelVersion ? { panelVersion } : {}),
    models: models as VisibilityConfig["models"],
  };

  const resolved = resolvePanel(candidate);
  const normalizedPrompts = resolved.map((p) => p.text);
  const normalizedPanel = config.panel
    ? resolved.map((p) => ({ id: p.id, text: p.text, kind: p.kind as PromptKind }))
    : undefined;

  return {
    ...candidate,
    prompts: normalizedPrompts,
    ...(normalizedPanel ? { panel: normalizedPanel } : {}),
  };
}

/** Validate a parsed JSON config. Throws a readable error for the CLI. */
export function readVisibilityConfig(raw: unknown): VisibilityConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("The config must be a JSON object.");
  const o = raw as Record<string, unknown>;
  const { prompts, panel } = parsePrompts(o.prompts);
  return normalizeVisibilityConfig({
    brand: o.brand as string,
    aliases: o.aliases as string[] | undefined,
    domain: o.domain as string,
    domains: o.domains as string[] | undefined,
    competitors: o.competitors as VisibilityConfig["competitors"],
    language: o.language as string | undefined,
    location: o.location as VisibilityLocation | undefined,
    prompts,
    ...(panel ? { panel } : {}),
    panelVersion: o.panelVersion as string | undefined,
    models: o.models as VisibilityConfig["models"],
  });
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort(codePointCompare)) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = canonicalize(v);
    }
    return out;
  }
  return value;
}

/**
 * Canonical SHA-256 fingerprint of the effective visibility panel.
 * Covers brand, aliases, domains, competitors, language, location and resolved prompts.
 * Excludes `models` and `panelVersion` (runtime / human label metadata).
 */
export function computePanelHash(config: VisibilityConfig): string {
  const canonical = normalizeVisibilityConfig(config);
  const extraDomains = [...(canonical.domains ?? [])].sort(codePointCompare);
  const aliases = [...new Set(canonical.aliases ?? [])].sort(codePointCompare);
  const competitors = (canonical.competitors ?? []).map((c) => {
    const compAliases = [...new Set(c.aliases ?? [])].sort(codePointCompare);
    const extras = [...(c.domains ?? [])].sort(codePointCompare);
    return {
      name: c.name,
      aliases: compAliases,
      ...(c.domain ? { domain: c.domain } : {}),
      ...(extras.length ? { domains: extras } : {}),
    };
  });
  const prompts = resolvePanel(canonical).map((p) => ({ id: p.id, text: p.text, kind: p.kind }));

  const payload = {
    schemaVersion: 1,
    brand: canonical.brand,
    aliases,
    domain: canonical.domain,
    ...(extraDomains.length ? { domains: extraDomains } : {}),
    competitors,
    ...(canonical.language ? { language: canonical.language } : {}),
    ...(canonical.location ? { location: canonical.location } : {}),
    prompts,
  };
  return createHash("sha256").update(JSON.stringify(canonicalize(payload)), "utf8").digest("hex");
}

/** A starting point printed by `geocheck visibility --init`. */
export const EXAMPLE_CONFIG: VisibilityConfig = {
  brand: "Example Bakery",
  aliases: ["Example Bakery Riverside"],
  domain: "example.com",
  language: "en-US",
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
