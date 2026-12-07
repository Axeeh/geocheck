/** A failed call, worth retrying (rate limit, overload, network, timeout) or not. */
export class EngineError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}
