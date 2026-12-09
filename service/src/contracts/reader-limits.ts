import { HttpException, HttpStatus } from "@nestjs/common";

/** A drafter read too many files in a short time: 429, try again after `Retry-After` seconds. */
export const READER_BUSY = "MILESTONE_READER_BUSY";

const positive = (raw: string | undefined, fallback: number) => {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

/**
 * How long one model call may take, and how often it is retried, before the drafter is told to
 * type by hand (502 MILESTONE_READER_FAILED). Without a limit the SDKs wait up to ten minutes.
 */
export const readerTimeout = () => ({
  timeout: positive(process.env.MILESTONE_READER_TIMEOUT_MS, 90_000),
  maxRetries: 1,
});

/**
 * Each model call costs money and up to a minute of a model's time, so one user may read at most
 * `MILESTONE_READER_CALLS` files in `MILESTONE_READER_WINDOW_S` seconds (10 in 10 minutes by
 * default). The count is kept in memory per instance: enough to stop a stuck button or a script,
 * not a billing system.
 */
export class ReaderQuota {
  private readonly calls = new Map<string, number[]>();

  constructor(
    private readonly limit = positive(process.env.MILESTONE_READER_CALLS, 10),
    private readonly windowMs = positive(
      process.env.MILESTONE_READER_WINDOW_S,
      600,
    ) * 1000,
  ) {}

  /**
   * Counts a call by `userId` at `now`; throws 429 MILESTONE_READER_BUSY when the user has used
   * the window up, saying in `retryAfter` how many seconds until the oldest call leaves it.
   */
  take(userId: string, now = Date.now()): void {
    const recent = (this.calls.get(userId) ?? []).filter(
      (at) => now - at < this.windowMs,
    );
    if (recent.length >= this.limit) {
      this.calls.set(userId, recent);
      const retryAfter = Math.max(
        1,
        Math.ceil((recent[0] + this.windowMs - now) / 1000),
      );
      throw new ReaderBusy(retryAfter);
    }
    recent.push(now);
    this.calls.set(userId, recent);
  }
}

/** 429 with the seconds to wait; the controller copies them into the `Retry-After` header. */
export class ReaderBusy extends HttpException {
  constructor(readonly retryAfter: number) {
    super(READER_BUSY, HttpStatus.TOO_MANY_REQUESTS);
  }
}
