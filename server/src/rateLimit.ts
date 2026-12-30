// Requests a minute per address, so one misbehaving client (or a scraper)
// can't starve the crews. In memory only: addresses are never logged or
// stored, and each count is dropped when its minute is over.

/** Addresses tracked at most: past this the oldest are forgotten, so a flood of addresses can't grow memory without end. */
export const MAX_TRACKED = 20_000;

export class RateLimiter {
  private counts = new Map<string, { windowStart: number; n: number }>();
  private lastSweep = -Infinity;

  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts a request; false when this address is over its limit for the minute. */
  allow(key: string): boolean {
    const t = this.now();
    const c = this.counts.get(key);
    if (!c || t - c.windowStart >= 60_000) {
      this.counts.set(key, { windowStart: t, n: 1 });
      this.sweep(t);
      return true;
    }
    c.n++;
    return c.n <= this.perMinute;
  }

  /** Forgets finished minutes, now and then. */
  private sweep(t: number) {
    if (this.counts.size < 1000) return;
    // The full pass at most once a second: run on every new address, a flood
    // of addresses made each request scan them all.
    if (t - this.lastSweep >= 1000) {
      this.lastSweep = t;
      for (const [k, c] of this.counts) if (t - c.windowStart >= 60_000) this.counts.delete(k);
    }
    // Still too many (all within the minute): drop the oldest. Maps keep insertion order.
    for (const k of this.counts.keys()) {
      if (this.counts.size <= MAX_TRACKED) break;
      this.counts.delete(k);
    }
  }
}
