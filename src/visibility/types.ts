/**
 * Answer engines geocheck can ask: four provider APIs with web search on
 * (billed per call), and two signed-in agent CLIs that use the person's
 * ChatGPT or Claude subscription instead.
 */
export type EngineId = "openai" | "perplexity" | "gemini" | "anthropic" | "codex" | "claude-code";
export type EngineKind = "api" | "cli";

export type PromptKind = "discovery" | "control" | "brand";

export interface PanelPrompt {
  id: string;
  text: string;
  kind: PromptKind;
}

export type PromptInput = string | PanelPrompt;

export interface ResolvedPrompt {
  id: string;
  text: string;
  kind: PromptKind | "legacy";
}

export type LocationMode = "api" | "prompt_only" | "api_default_us";

export type AnswerState = "pending" | "rate_limited" | "completed" | "error";

export interface Competitor {
  name: string;
  aliases?: string[];
  domain?: string;
  /** Additional domains belonging to this competitor (IDN supported). */
  domains?: string[];
}

export interface VisibilityLocation {
  /** ISO 3166-1 alpha-2, e.g. "IT". */
  country?: string;
  region?: string;
  city?: string;
  /** IANA time zone name, e.g. "Europe/Rome". Numeric offsets are rejected. */
  timezone?: string;
}

/** The questions to ask and who counts as you or a competitor. Usually a JSON file. */
export interface VisibilityConfig {
  brand: string;
  aliases?: string[];
  /** Your primary domain, e.g. "example.com". Subdomains count as yours. */
  domain: string;
  /** Additional domains belonging to your brand (e.g. national ccTLDs, IDNs). */
  domains?: string[];
  competitors?: Competitor[];
  /** BCP-47 language tag used for segmentation and text normalization, e.g. "en-US", "ja-JP". */
  language?: string;
  location?: VisibilityLocation;
  /** Questions a customer would ask, in the language your customers use. */
  prompts: string[];
  /** Structured panel definitions when the config uses typed prompt objects. */
  panel?: PanelPrompt[];
  /** Human-readable panel version label, e.g. "1.0". */
  panelVersion?: string;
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
  /** Model label for reporting (provider-reported when available, otherwise requested). */
  model: string;
  /** Exact model reported by the provider or CLI, omitted when unreported. */
  actualModel?: string;
  /** Total HTTP requests or CLI invocations made to produce this answer. */
  httpCalls?: number;
}

export interface EngineFingerprint {
  id: EngineId;
  kind: EngineKind;
  requestedModel: string;
  /** First observed provider-reported model for this engine in the store. */
  actualModel?: string;
  /** Distinct provider-reported models observed across completed records (surfaces model drift). */
  actualModels?: string[];
  locationMode: LocationMode;
  cliVersion?: string;
}

export interface VisibilityJobKey {
  engine: EngineId;
  promptId: string;
  run: number;
}

export interface VisibilityManifest {
  schemaVersion: 1;
  panelHash: string;
  panelVersion?: string;
  runs: number;
  engines: readonly EngineFingerprint[];
  createdAt?: string;
  updatedAt?: string;
}

export type StoredVisibilityRecord = VisibilityJobKey & {
  updatedAt: string;
} & (
  | { state: "pending" }
  | { state: "rate_limited"; error: string; retryAt?: string }
  | { state: "completed"; answer: EngineAnswer }
  | { state: "error"; error: string }
);

export interface VisibilityStore {
  readonly dir: string;
  readonly manifest: VisibilityManifest;
  read(key: VisibilityJobKey): Promise<StoredVisibilityRecord | undefined>;
  list(): Promise<StoredVisibilityRecord[]>;
  write(record: StoredVisibilityRecord): Promise<void>;
  remove(key: VisibilityJobKey): Promise<void>;
  close(): Promise<void>;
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
  promptId?: string;
  promptKind?: PromptKind | "legacy";
  engine: EngineId;
  model: string;
  actualModel?: string;
  run: number;
  ok: boolean;
  state?: AnswerState;
  /** Why the answer is missing. A failed call is "not measured", never "not mentioned". */
  error?: string;
  retryAt?: string;
  httpCalls?: number;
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
  promptId?: string;
  promptKind?: PromptKind | "legacy";
  byEngine: Partial<Record<EngineId, { answers: number; mentioned: number; cited: number; failed: number }>>;
}

export interface VisibilityRunCounts {
  planned: number;
  attempted: number;
  completed: number;
  failed: number;
  rateLimited: number;
  pending: number;
  skippedByCap: number;
  deferredByRateLimit: number;
  httpCalls: number;
  stoppedByCap: boolean;
  hasStore?: boolean;
}

export interface VisibilityReportEngine {
  id: EngineId;
  model: string;
  requestedModel?: string;
  actualModels?: string[];
  cliVersion?: string;
  locationMode?: LocationMode;
  note?: string;
}

export interface VisibilityReport {
  tool: "geocheck";
  kind: "visibility";
  version: string;
  createdAt: string;
  brand: string;
  domain: string;
  domains?: string[];
  language?: string;
  panelVersion?: string;
  panelHash?: string;
  panel?: PanelPrompt[];
  runs: number;
  location?: VisibilityLocation;
  engines: VisibilityReportEngine[];
  prompts: string[];
  counts?: VisibilityRunCounts;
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
  /** Caveats when partial coverage or incompatible channels restricted or suppressed comparisons. */
  warnings?: string[];
}
