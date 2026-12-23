export interface RateLimiterOptions {
  readonly minIntervalMs?: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_MIN_INTERVAL_MS = 1050;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Serializes outgoing Shelly Cloud requests so consecutive calls are spaced
 * by at least `minIntervalMs` (default 1050 ms to stay safely under Shelly
 * Cloud's 1 request/second per-account limit).
 */
export class RateLimiter {
  private readonly minIntervalMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private tail: Promise<void> = Promise.resolve();
  private lastRequestAt = Number.NEGATIVE_INFINITY;

  constructor(options: RateLimiterOptions = {}) {
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS);
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
  }

  schedule<T>(task: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const elapsed = this.now() - this.lastRequestAt;
      const waitMs = this.minIntervalMs - elapsed;
      if (waitMs > 0 && Number.isFinite(waitMs)) {
        await this.sleep(waitMs);
      }
      this.lastRequestAt = this.now();
      return task();
    };

    const resultPromise = this.tail.then(run, run);
    this.tail = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
  }
}
