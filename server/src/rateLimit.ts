// Requests a minute (or an hour) per address, so one misbehaving client (or a
// scraper) can't starve the crews. In memory only: addresses are never logged
// or stored, and each count is dropped when its time is over.
import { isIP } from "node:net";

/** Addresses tracked at most: past this the oldest are forgotten, so a flood of addresses can't grow memory without end. */
export const MAX_TRACKED = 20_000;

export class RateLimiter {
  private counts = new Map<string, { windowStart: number; n: number }>();
  private lastSweep = -Infinity;

  constructor(
    private readonly most: number,
    private readonly now: () => number = Date.now,
    private readonly windowMs = 60_000,
  ) {}

  /** Counts a request; false when this address is over its limit for now. */
  allow(key: string): boolean {
    const t = this.now();
    const c = this.counts.get(key);
    if (!c || t - c.windowStart >= this.windowMs) {
      this.counts.set(key, { windowStart: t, n: 1 });
      this.sweep(t);
      return true;
    }
    c.n++;
    return c.n <= this.most;
  }

  /** Forgets finished counts, now and then. */
  private sweep(t: number) {
    if (this.counts.size < 1000) return;
    // The full pass at most once a second: run on every new address, a flood
    // of addresses made each request scan them all.
    if (t - this.lastSweep >= 1000) {
      this.lastSweep = t;
      for (const [k, c] of this.counts) if (t - c.windowStart >= this.windowMs) this.counts.delete(k);
    }
    // Still too many (none finished): drop the oldest. Maps keep insertion order.
    for (const k of this.counts.keys()) {
      if (this.counts.size <= MAX_TRACKED) break;
      this.counts.delete(k);
    }
  }
}

/**
 * The address to count by: one home or phone has a whole IPv6 /64 to pick from, so its first four groups stand for it.
 * A site or a hosting customer can have a /48: three groups.
 */
export function network(ip: string, groupsKept = 4): string {
  if (isIP(ip) !== 6) return ip;
  const [head = "", tail] = ip.toLowerCase().split("%")[0]!.split("::");
  const groups = head ? head.split(":") : [];
  // ::ffff:1.2.3.4 is an IPv4 address.
  if (!groups.length && tail?.includes(".")) return tail.split(":").at(-1)!;
  if (tail !== undefined) {
    const after = tail ? tail.split(":").length : 0;
    while (groups.length + after < 8) groups.push("0");
    groups.push(...(tail ? tail.split(":") : []));
  }
  return groups.slice(0, groupsKept).map((g) => parseInt(g, 16).toString(16)).join(":");
}
