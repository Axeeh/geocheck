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

export interface RateInterval {
  low: number;
  high: number;
}

export interface QuestionBootstrap {
  /** Distinct questions with at least one measured answer in this scope. */
  questions: number;
  /** 95% percentile intervals. At least two measured questions are needed. */
  intervals: {
    mentionRate: RateInterval;
    citationRate: RateInterval;
    sourceRate: RateInterval;
  } | null;
}

export interface VisibilityMetrics {
  answers: number;
  failed: number;
  mentionRate: Rate | null;
  citationRate: Rate | null;
  sourceRate: Rate | null;
  /** Absent in older summaries and in the pooled overall metrics of mixed runs. */
  questionBootstrap?: QuestionBootstrap;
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

export interface CompetitorSummary { name: string; mentionRate: number | null; citationRate: number | null; shareOfVoice: number | null }

export interface TopDomain { domain: string; answers: number; owner: "you" | "competitor" | "other"; name?: string }

/** Aggregates of one channel: only the engines of that channel, never pooled with the other. */
export interface ChannelSummary {
  channel: EngineKind;
  engines: EngineId[];
  metrics: VisibilityMetrics;
  /** Absent when derived from a pre-0.3.0 report, which lacks the competitor configuration. */
  competitors?: CompetitorSummary[];
  /** Absent when derived from a pre-0.3.0 report. */
  topDomains?: TopDomain[];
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
    /**
     * Pooled over every engine of the run. When the run mixes API engines and CLI
     * coding agents (`mixedChannels`), this pools two different channels: read
     * `byChannel` instead. Kept for older consumers.
     */
    overall: VisibilityMetrics;
    byEngine: Partial<Record<EngineId, VisibilityMetrics>>;
    /**
     * One entry per channel present in the run (API engines, CLI coding agents),
     * never pooled across channels. Missing in reports written before 0.3.0: use
     * `channelSummaries()` to read it from any report.
     */
    byChannel?: Partial<Record<EngineKind, ChannelSummary>>;
    /**
     * Typed panels with more than one prompt kind: metrics per channel and prompt kind.
     * Brand questions name you, so their mentions measure recall, not discovery.
     */
    byKind?: Partial<Record<EngineKind, Partial<Record<PromptKind, VisibilityMetrics>>>>;
    /** True when the run has both API engines and CLI coding agents. */
    mixedChannels?: boolean;
    byPrompt: PromptRow[];
    /** Pooled over every engine (see `overall`); per channel in `byChannel`. */
    competitors: CompetitorSummary[];
    /** Most cited domains: who the engines quote instead of (or besides) you. Pooled like `competitors`. */
    topDomains: TopDomain[];
  };
  comparison?: VisibilityComparison;
}

export interface MetricChange {
  metric: "mentionRate" | "citationRate" | "sourceRate";
  /**
   * "overall": both runs use one and the same channel with the same engines.
   * "api" / "cli": one channel of a run that mixes channels (or whose channels differ).
   * An engine id: that engine alone.
   */
  scope: "overall" | EngineKind | EngineId;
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
  /**
   * Gained/lost questions per channel, filled when either run mixes channels. Then
   * the top-level `gained` and `lost` stay empty: they never pool API and CLI answers.
   */
  byChannel?: Partial<Record<EngineKind, { gained: string[]; lost: string[] }>>;
  /** Caveats when partial coverage or incompatible channels restricted or suppressed comparisons. */
  warnings?: string[];
}

/** What a person says about one answer. */
export interface AnswerLabel {
  /** Hash of the engine, the question, the run and the answer text. */
  id: string;
  engine: EngineId;
  prompt: string;
  promptId?: string;
  run: number;
  /** Whether the answer names the brand. null: not labelled yet. "unsure": read, and left out of the brand's rates. */
  mentioned: boolean | "unsure" | null;
  /** Competitor name to whether the answer names it. null: asked and skipped. A missing name was never asked. Neither counts. */
  competitors: Record<string, boolean | null>;
  labeledAt?: string;
  /** The answer text, only in files written by `geocheck label --template`. */
  answer?: string;
}

/** The file `geocheck label` writes. */
export interface VisibilityLabels {
  tool: "geocheck";
  kind: "visibility-labels";
  schemaVersion: 1;
  brand: string;
  domain: string;
  createdAt: string;
  updatedAt: string;
  labels: AnswerLabel[];
}

/** How the matching compares with the labels, for one name. Rates are null when nothing can be divided. */
export interface MatchScore {
  labeled: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  trueNegatives: number;
  /** Of the answers the matching counted, how many really name it. */
  precision: Rate | null;
  /** Of the answers that really name it, how many the matching counted. */
  recall: Rate | null;
  agreement: Rate | null;
  /** Mention rate over the labelled answers, according to the matching and to the labels. */
  toolRate: Rate | null;
  labelRate: Rate | null;
}

export interface LabelDisagreement {
  id: string;
  engine: EngineId;
  prompt: string;
  run: number;
  name: string;
  entity: "brand" | "competitor";
  /** "false-match": counted, but the label says no. "missed": the label says yes, but not counted. */
  error: "false-match" | "missed";
  excerpt: string;
}

export interface LabelChannelScore {
  channel: EngineKind;
  brand: MatchScore;
  /** The brand score of each engine. */
  byEngine: Partial<Record<EngineId, MatchScore>>;
  competitors: (MatchScore & { name: string })[];
}

/** What `geocheck eval --format json` writes. */
export interface LabelEvaluation {
  tool: "geocheck";
  kind: "visibility-eval";
  version: string;
  createdAt: string;
  /** The brand the labels are about. */
  brand: string;
  domain: string;
  reportDate: string;
  reportVersion: string;
  /** "report": the verdicts saved in the report. "config": the answers matched again with a config. */
  matching: "report" | "config";
  /** The brand name in the config, which may differ from `brand` when other names are being tried. */
  configBrand?: string;
  counts: {
    /** Measured answers in the report. */
    answers: number;
    labeled: number;
    unsure: number;
    /** Labels of answers that are not in this report. */
    unmatched: number;
  };
  /** Labelled competitors the config does not have, under that exact name: they could not be compared. */
  ignoredNames: string[];
  /** One entry per channel with labelled answers, never pooled. */
  channels: LabelChannelScore[];
  disagreements: LabelDisagreement[];
}
