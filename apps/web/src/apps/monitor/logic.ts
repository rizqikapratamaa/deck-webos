import type { MonitorFrame, ProcStats } from '@deck/shared';

/** Samples kept per sparkline: 60 × 2 s = the last two minutes (ADR-0009: browser only). */
export const HISTORY = 60;

export interface History {
  cpu: number[];
  mem: number[];
  swap: number[];
  rx: number[];
  tx: number[];
}

export const emptyHistory = (): History => ({ cpu: [], mem: [], swap: [], rx: [], tx: [] });

/** Appends to a fixed-size buffer, dropping the oldest sample. Returns a new array. */
export function pushCapped(buf: number[], v: number, max = HISTORY): number[] {
  return [...buf.slice(Math.max(0, buf.length - max + 1)), v];
}

export function percent(used: number, total: number): number {
  return total > 0 ? Math.min(100, Math.max(0, (used / total) * 100)) : 0;
}

/** Adds one frame's samples. `cpu` and `net` are null on the first frame (no delta yet). */
export function addFrame(h: History, f: MonitorFrame): History {
  return {
    cpu: f.cpu ? pushCapped(h.cpu, f.cpu.total) : h.cpu,
    mem: pushCapped(h.mem, percent(f.mem.usedBytes, f.mem.totalBytes)),
    swap: pushCapped(h.swap, percent(f.mem.swapUsedBytes, f.mem.swapTotalBytes)),
    rx: f.net ? pushCapped(h.rx, f.net.rxBytesPerSec) : h.rx,
    tx: f.net ? pushCapped(h.tx, f.net.txBytesPerSec) : h.tx,
  };
}

/**
 * SVG polyline points for a sparkline in a `w × h` box. Samples are right-aligned on a
 * fixed `slots` grid so the line scrolls left as data arrives; y is scaled to `max`
 * (default: the largest sample, at least 1).
 */
export function sparkPoints(
  values: number[],
  w: number,
  h: number,
  max?: number,
  slots = HISTORY,
): string {
  const top = max ?? Math.max(1, ...values);
  const step = w / (slots - 1);
  const offset = slots - values.length;
  return values
    .map((v, i) => {
      const x = (offset + i) * step;
      const y = h - (Math.min(Math.max(v, 0), top) / top) * h;
      return `${round(x)},${round(y)}`;
    })
    .join(' ');
}

const round = (n: number) => Math.round(n * 100) / 100;

export type SortKey = 'cpu' | 'mem';

/** Filters by command, user or pid (case-insensitive) and sorts descending by the key. */
export function sortProcs(procs: ProcStats[], key: SortKey, filter: string): ProcStats[] {
  const q = filter.trim().toLowerCase();
  const rows = q
    ? procs.filter(
        (p) =>
          p.command.toLowerCase().includes(q) ||
          p.user.toLowerCase().includes(q) ||
          String(p.pid) === q,
      )
    : [...procs];
  return rows.sort((a, b) => b[key] - a[key] || a.pid - b.pid);
}

/** Bar colour level for a usage percentage. */
export function level(pct: number): 'ok' | 'warn' | 'danger' {
  return pct >= 90 ? 'danger' : pct >= 75 ? 'warn' : 'ok';
}
