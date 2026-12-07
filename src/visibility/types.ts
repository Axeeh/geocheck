/**
 * Answer engines geocheck can ask: four provider APIs with web search on
 * (billed per call), and two signed-in agent CLIs that use the person's
 * ChatGPT or Claude subscription instead.
 */
export type EngineId = "openai" | "perplexity" | "gemini" | "anthropic" | "codex" | "claude-code";

export interface Competitor {
  name: string;
  aliases?: string[];
  domain?: string;
}

export interface VisibilityLocation {
  /** ISO 3166-1 alpha-2, e.g. "IT". */
  country?: string;
  region?: string;
  city?: string;
  /** IANA time zone, e.g. "Europe/Rome". */
  timezone?: string;
}

/** The questions to ask and who counts as you or a competitor. Usually a JSON file. */
export interface VisibilityConfig {
  brand: string;
  aliases?: string[];
  /** Your domain, e.g. "example.com". Subdomains count as yours. */
  domain: string;
  competitors?: Competitor[];
  location?: VisibilityLocation;
  /** Questions a customer would ask, in the language your customers use. */
  prompts: string[];
  /** Per-engine model overrides. */
  models?: Partial<Record<EngineId, string>>;
}

export interface Source {
  url: string;
  title?: string;
}

/** What an engine returned, normalized. */
export interface EngineAnswer {
  text: string;
  /** Sources the answer cites inline. */
  citations: Source[];
  /** Sources the engine consulted, cited or not (when the API exposes them). */
  sources: Source[];
  model: string;
}

export interface AnswerAnalysis {
  /** The brand, an alias or the domain appears in the answer text. */
  mentioned: boolean;
  /** The answer cites a page on your domain. */
  cited: boolean;
  /** A page on your domain was among the sources consulted. */
  sourced: boolean;
  /** 1 = named first among the brands the answer names; null when not mentioned. */
  position: number | null;
  /** Names of competitors mentioned, in order of first appearance. */
  competitorsMentioned: string[];
  competitorsCited: string[];
  /** Hostnames cited, without "www.". */
  citedDomains: string[];
}

export interface AnswerRecord {
  prompt: string;
  engine: EngineId;
  model: string;
  run: number;
  ok: boolean;
  /** Why the answer is missing. A failed call is "not measured", never "not mentioned". */
  error?: string;
  text?: string;
  citations?: Source[];
  sources?: Source[];
  analysis?: AnswerAnalysis;
}

/** A rate with a 95% Wilson interval, so small samples look as uncertain as they are. */
export interface Rate {
  value: number;
  low: number;
  high: number;
  hits: number;
  n: number;
}

export interface VisibilityMetrics {
  answers: number;
  failed: number;
  mentionRate: Rate | null;
  citationRate: Rate | null;
  sourceRate: Rate | null;
  /** Mean position when mentioned (1 = first). */
  avgPosition: number | null;
  /** Your share of all brand mentions (you + competitors), across answers. */
  shareOfVoice: number | null;
}

export interface PromptRow {
  prompt: string;
  byEngine: Partial<Record<EngineId, { answers: number; mentioned: number; cited: number; failed: number }>>;
}

export interface VisibilityReport {
  tool: "geocheck";
  kind: "visibility";
  version: string;
  createdAt: string;
  brand: string;
  domain: string;
  runs: number;
  location?: VisibilityLocation;
  engines: { id: EngineId; model: string; note?: string }[];
  prompts: string[];
  results: AnswerRecord[];
  summary: {
    overall: VisibilityMetrics;
    byEngine: Partial<Record<EngineId, VisibilityMetrics>>;
    byPrompt: PromptRow[];
    competitors: { name: string; mentionRate: number | null; citationRate: number | null; shareOfVoice: number | null }[];
    /** Most cited domains: who the engines quote instead of (or besides) you. */
    topDomains: { domain: string; answers: number; owner: "you" | "competitor" | "other"; name?: string }[];
  };
  comparison?: VisibilityComparison;
}

export interface MetricChange {
  metric: "mentionRate" | "citationRate" | "sourceRate";
  scope: "overall" | EngineId;
  before: number;
  after: number;
  /** Percentage points. */
  delta: number;
  /** Two-proportion z-test at 95%: false means the change is within sampling noise. */
  significant: boolean;
}

export interface VisibilityComparison {
  baselineDate: string;
  changes: MetricChange[];
  /** Prompts where you went from mentioned in most answers to fewer, or back. */
  gained: string[];
  lost: string[];
}
