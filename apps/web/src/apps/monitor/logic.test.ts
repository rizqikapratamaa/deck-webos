import { describe, expect, it } from 'vitest';
import type { MonitorFrame, ProcStats } from '@deck/shared';
import {
  addFrame,
  emptyHistory,
  level,
  percent,
  pushCapped,
  sortProcs,
  sparkPoints,
} from './logic';

const frame = (over: Partial<MonitorFrame> = {}): MonitorFrame => ({
  t: 'frame',
  ts: 0,
  uptimeSec: 10,
  load: [0, 0, 0],
  cpu: { total: 50, cores: [40, 60] },
  mem: { totalBytes: 100, usedBytes: 25, availableBytes: 75, swapTotalBytes: 0, swapUsedBytes: 0 },
  disks: [],
  net: { rxBytesPerSec: 10, txBytesPerSec: 20 },
  procs: [],
  ...over,
});

describe('pushCapped', () => {
  it('appends without mutating', () => {
    const a = [1, 2];
    expect(pushCapped(a, 3)).toEqual([1, 2, 3]);
    expect(a).toEqual([1, 2]);
  });
  it('drops the oldest beyond the cap', () => {
    expect(pushCapped([1, 2, 3], 4, 3)).toEqual([2, 3, 4]);
    expect(
      pushCapped(
        Array.from({ length: 60 }, (_, i) => i),
        60,
      ),
    ).toHaveLength(60);
  });
});

describe('addFrame', () => {
  it('skips cpu and net on the first frame (null) but records memory', () => {
    const h = addFrame(emptyHistory(), frame({ cpu: null, net: null }));
    expect(h).toEqual({ cpu: [], mem: [25], swap: [0], rx: [], tx: [] });
  });
  it('records every series once deltas exist', () => {
    const h = addFrame(emptyHistory(), frame());
    expect(h).toEqual({ cpu: [50], mem: [25], swap: [0], rx: [10], tx: [20] });
  });
});

describe('percent', () => {
  it('handles zero totals (no swap) and clamps', () => {
    expect(percent(5, 0)).toBe(0);
    expect(percent(1, 4)).toBe(25);
    expect(percent(5, 4)).toBe(100);
  });
});

describe('sparkPoints', () => {
  it('right-aligns samples on the slot grid and scales to max', () => {
    expect(sparkPoints([0, 50, 100], 100, 10, 100, 3)).toBe('0,10 50,5 100,0');
    expect(sparkPoints([100], 100, 10, 100, 3)).toBe('100,0');
  });
  it('defaults max to the largest sample and clamps out-of-range values', () => {
    expect(sparkPoints([2, 4], 10, 10, undefined, 2)).toBe('0,5 10,0');
    expect(sparkPoints([-5, 200], 10, 10, 100, 2)).toBe('0,10 10,0');
  });
  it('returns nothing for no samples', () => {
    expect(sparkPoints([], 100, 10)).toBe('');
  });
});

describe('sortProcs', () => {
  const p = (pid: number, cpu: number, mem: number, command: string, user = 'root'): ProcStats => ({
    pid,
    cpu,
    mem,
    command,
    user,
    elapsed: '00:01',
  });
  const procs = [p(1, 5, 30, 'systemd'), p(2, 50, 1, 'node', 'qika'), p(3, 5, 2, 'sshd')];
  it('sorts descending by cpu or mem, ties by pid', () => {
    expect(sortProcs(procs, 'cpu', '').map((x) => x.pid)).toEqual([2, 1, 3]);
    expect(sortProcs(procs, 'mem', '').map((x) => x.pid)).toEqual([1, 3, 2]);
  });
  it('filters by command, user or exact pid', () => {
    expect(sortProcs(procs, 'cpu', 'SSH').map((x) => x.pid)).toEqual([3]);
    expect(sortProcs(procs, 'cpu', 'qika').map((x) => x.pid)).toEqual([2]);
    expect(sortProcs(procs, 'cpu', '1').map((x) => x.pid)).toEqual([1]);
  });
  it('does not mutate the input', () => {
    sortProcs(procs, 'mem', '');
    expect(procs.map((x) => x.pid)).toEqual([1, 2, 3]);
  });
});

describe('level', () => {
  it('maps usage to colour levels', () => {
    expect(level(10)).toBe('ok');
    expect(level(80)).toBe('warn');
    expect(level(95)).toBe('danger');
  });
});
