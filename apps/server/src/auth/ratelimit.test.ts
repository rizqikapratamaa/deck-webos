import { describe, expect, it } from 'vitest';
import { Backoff, TokenBucket } from './ratelimit.js';

describe('Backoff', () => {
  const opts = { free: 3, baseMs: 1000, maxMs: 8000, forgetMs: 3_600_000 };

  it('allows the free failures, then backs off exponentially up to the cap', () => {
    let t = 0;
    const b = new Backoff(opts, () => t);
    for (let i = 0; i < 3; i++) b.fail('ip');
    expect(b.retryAfter('ip')).toBe(0);
    b.fail('ip');
    expect(b.retryAfter('ip')).toBe(1000);
    b.fail('ip');
    expect(b.retryAfter('ip')).toBe(2000);
    b.fail('ip');
    b.fail('ip');
    b.fail('ip');
    expect(b.retryAfter('ip')).toBe(8000);
    t += 8000;
    expect(b.retryAfter('ip')).toBe(0);
  });

  it('keeps keys independent and resets on success', () => {
    const b = new Backoff({ ...opts, free: 0 }, () => 0);
    b.fail('a');
    expect(b.retryAfter('a')).toBe(1000);
    expect(b.retryAfter('b')).toBe(0);
    b.reset('a');
    expect(b.retryAfter('a')).toBe(0);
  });

  it('forgets old failures', () => {
    let t = 0;
    const b = new Backoff({ ...opts, free: 0 }, () => t);
    b.fail('a');
    t = opts.forgetMs + 1;
    expect(b.retryAfter('a')).toBe(0);
    expect(b.failures('a')).toBe(0);
  });
});

describe('TokenBucket', () => {
  it('refills over time', () => {
    let t = 0;
    const tb = new TokenBucket(2, 1, () => t);
    expect(tb.take('k')).toBe(true);
    expect(tb.take('k')).toBe(true);
    expect(tb.take('k')).toBe(false);
    t = 1000;
    expect(tb.take('k')).toBe(true);
    expect(tb.take('k', 5)).toBe(false);
  });
});
