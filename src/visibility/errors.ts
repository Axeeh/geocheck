export type EngineErrorCode = "rate_limit" | "budget" | "error";

export interface EngineErrorOptions {
  code?: EngineErrorCode;
  /** True when an earlier HTTP request in a multi-turn call already succeeded (e.g. Anthropic pause_turn). */
  partialBilling?: boolean;
  /** Optional ISO-8601 timestamp parsed from a provider Retry-After header. */
  retryAt?: string;
}

/** A failed call, worth retrying (rate limit, overload, network, timeout) or not. */
export class EngineError extends Error {
  readonly code: EngineErrorCode;
  readonly partialBilling: boolean;
  readonly retryAt?: string;

  constructor(message: string, readonly retryable: boolean, options?: EngineErrorOptions) {
    super(message);
    this.code = options?.code ?? "error";
    this.partialBilling = options?.partialBilling ?? false;
    if (options?.retryAt) this.retryAt = options.retryAt;
  }
}
