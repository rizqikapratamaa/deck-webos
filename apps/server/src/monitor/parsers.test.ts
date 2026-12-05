import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cpuPercent,
  parseDf,
  parseLoadavg,
  parseMeminfo,
  parseNetDev,
  parseProcStat,
  parsePs,
  parseUptime,
  splitSections,
} from './parsers.js';

const fx = (name: string) =>
  readFileSync(new URL(`../../../../test-fixtures/monitor/${name}`, import.meta.url), 'utf8');

describe('/proc/stat', () => {
  it('parses many cores and computes deltas', () => {
    const a = parseProcStat(fx('proc-stat-64core-a.txt'))!;
    const b = parseProcStat(fx('proc-stat-64core-b.txt'))!;
    expect(a.cores).toHaveLength(64);
    const pct = cpuPercent(a.total, b.total);
    expect(pct).toBeGreaterThan(0);
    expect(pct).toBeLessThan(100);
    expect(cpuPercent(a.cores[0]!, b.cores[0]!)).toBeCloseTo(pct, 0);
  });
  it('returns null for garbage and 0 for no progress', () => {
    expect(parseProcStat('nothing here')).toBeNull();
    const t = { idle: 1, total: 2 };
    expect(cpuPercent(t, t)).toBe(0);
  });
});

describe('meminfo', () => {
  it('handles a host without swap', () => {
    const m = parseMeminfo(fx('meminfo-noswap.txt'));
    expect(m.totalBytes).toBe(8040516 * 1024);
    expect(m.usedBytes).toBe((8040516 - 6040516) * 1024);
    expect(m.swapTotalBytes).toBe(0);
    expect(m.swapUsedBytes).toBe(0);
  });
  it('falls back when MemAvailable is missing (old kernels)', () => {
    const m = parseMeminfo(fx('meminfo-old-kernel.txt'));
    expect(m.availableBytes).toBe((512000 + 100000 + 400000) * 1024);
    expect(m.swapUsedBytes).toBe(524288 * 1024);
  });
});

describe('loadavg / uptime', () => {
  it('parses', () => {
    expect(parseLoadavg('0.52 0.58 0.59 2/412 12345\n')).toEqual([0.52, 0.58, 0.59]);
    expect(parseLoadavg('')).toEqual([0, 0, 0]);
    expect(parseUptime('350735.47 234388.90\n')).toBe(350735);
    expect(parseUptime('x')).toBe(0);
  });
});

describe('net/dev', () => {
  it('sums interfaces except loopback', () => {
    expect(parseNetDev(fx('net-dev.txt'))).toEqual({ rx: 1_020_000, tx: 530_000 });
  });
});

describe('df -PkT', () => {
  it('keeps real mounts, mounts with spaces, drops pseudo and duplicates', () => {
    const d = parseDf(fx('df-PkT.txt'));
    expect(d.map((x) => x.mount)).toEqual(['/', '/srv/media files']);
    expect(d[0]!.sizeBytes).toBe(102400000 * 1024);
  });
  it('keeps the overlay root inside containers', () => {
    expect(parseDf(fx('df-container.txt')).map((x) => x.mount)).toEqual(['/', '/etc/hosts']);
  });
});

describe('ps', () => {
  it('parses long user names, spaces and unicode in commands', () => {
    const p = parsePs(fx('ps.txt'));
    expect(p).toHaveLength(5);
    expect(p[0]).toEqual({
      pid: 1234,
      user: 'qika',
      cpu: 98.5,
      mem: 2.1,
      elapsed: '01:02:03',
      command: 'node',
    });
    expect(p[2]!.user).toBe('a-very-long-username-indeed-12345');
    expect(p[2]!.command).toBe('tmux: server');
    expect(p[4]!.command).toBe('文件处理器');
  });
  it('respects the limit', () => {
    expect(parsePs(fx('ps.txt'), 2)).toHaveLength(2);
  });
});

describe('splitSections', () => {
  it('splits marked output', () => {
    expect(splitSections('@@a\n1\n2\n@@b\n3')).toEqual({ a: '1\n2', b: '3' });
  });
});
