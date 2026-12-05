/**
 * Throttling primitives (ADR-0005). Both are in-memory: Deck is one process, and a
 * restart resetting counters is acceptable for a single-user tool behind 2FA.
 */

export interface BackoffOptions {
  /** Failures allowed before any lockout. */
  free: number;
  baseMs: number;
  maxMs: number;
  /** Forget a key after this long without failures. */
  forgetMs: number;
}

interface BackoffEntry {
  failures: number;
  lockedUntil: number;
  lastFailure: number;
}

/** Exponential backoff per key: after `free` failures, lock for base * 2^(n - free - 1). */
export class Backoff {
  private entries = new Map<string, BackoffEntry>();
  constructor(
    private readonly o: BackoffOptions,
    private readonly now: () => number = Date.now,
  ) {}

  /** Milliseconds the key must still wait (0 = allowed). */
  retryAfter(key: string): number {
    const e = this.entries.get(key);
    if (!e) return 0;
    const t = this.now();
    if (t - e.lastFailure > this.o.forgetMs) {
      this.entries.delete(key);
      return 0;
    }
    return Math.max(0, e.lockedUntil - t);
  }

  fail(key: string): number {
    const t = this.now();
    const e = this.entries.get(key) ?? { failures: 0, lockedUntil: 0, lastFailure: t };
    e.failures++;
    e.lastFailure = t;
    const over = e.failures - this.o.free;
    if (over > 0) e.lockedUntil = t + Math.min(this.o.maxMs, this.o.baseMs * 2 ** (over - 1));
    this.entries.set(key, e);
    this.gc(t);
    return e.failures;
  }

  failures(key: string): number {
    return this.entries.get(key)?.failures ?? 0;
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  private gc(t: number) {
    if (this.entries.size < 10_000) return;
    for (const [k, e] of this.entries)
      if (t - e.lastFailure > this.o.forgetMs) this.entries.delete(k);
  }
}

/** Token bucket per key (global request limit, terminal input). */
export class TokenBucket {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(
    private readonly capacity: number,
    private readonly refillPerSec: number,
    private readonly now: () => number = Date.now,
  ) {}

  take(key: string, n = 1): boolean {
    const t = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.capacity, at: t };
    b.tokens = Math.min(this.capacity, b.tokens + ((t - b.at) / 1000) * this.refillPerSec);
    b.at = t;
    const ok = b.tokens >= n;
    if (ok) b.tokens -= n;
    this.buckets.set(key, b);
    if (this.buckets.size > 10_000) {
      for (const [k, v] of this.buckets) if (v.tokens >= this.capacity) this.buckets.delete(k);
    }
    return ok;
  }
}
