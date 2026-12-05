import type { DiskStats, MemStats, ProcStats } from '@deck/shared';

/**
 * Pure parsers for /proc and command output (ADR-0009). They never throw on odd input:
 * unknown lines are skipped so one strange host does not blank the whole monitor.
 */

export const MONITOR_COMMAND =
  'for f in stat meminfo loadavg uptime net/dev; do echo "@@$f"; cat "/proc/$f" 2>/dev/null; done; ' +
  'echo "@@df"; df -PkT 2>/dev/null; ' +
  'echo "@@ps"; ps -eo pid,user:32,pcpu,pmem,etime,comm --sort=-pcpu 2>/dev/null | head -n 26';

export function splitSections(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let cur: string | null = null;
  let buf: string[] = [];
  for (const line of text.split('\n')) {
    const m = /^@@(\S+)$/.exec(line);
    if (m) {
      if (cur) out[cur] = buf.join('\n');
      cur = m[1]!;
      buf = [];
    } else if (cur) {
      buf.push(line);
    }
  }
  if (cur) out[cur] = buf.join('\n');
  return out;
}

export interface CpuTimes {
  idle: number;
  total: number;
}

export function parseProcStat(text: string): { total: CpuTimes; cores: CpuTimes[] } | null {
  let total: CpuTimes | null = null;
  const cores: { n: number; t: CpuTimes }[] = [];
  for (const line of text.split('\n')) {
    const m = /^cpu(\d*)\s+(.*)$/.exec(line);
    if (!m) continue;
    const f = m[2]!.trim().split(/\s+/).map(Number);
    if (f.length < 4 || f.some((x) => !Number.isFinite(x))) continue;
    // user nice system idle iowait irq softirq steal (guest is already counted in user)
    const [user = 0, nice = 0, system = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0] =
      f;
    const t = {
      idle: idle + iowait,
      total: user + nice + system + idle + iowait + irq + softirq + steal,
    };
    if (m[1] === '') total = t;
    else cores.push({ n: Number(m[1]), t });
  }
  if (!total) return null;
  cores.sort((a, b) => a.n - b.n);
  return { total, cores: cores.map((c) => c.t) };
}

export function cpuPercent(prev: CpuTimes, cur: CpuTimes): number {
  const dt = cur.total - prev.total;
  const di = cur.idle - prev.idle;
  if (dt <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round(((dt - di) / dt) * 1000) / 10));
}

export function parseMeminfo(text: string): MemStats {
  const kv: Record<string, number> = {};
  for (const line of text.split('\n')) {
    const m = /^(\w+(?:\(\w+\))?):\s+(\d+)(?:\s+kB)?/.exec(line);
    if (m) kv[m[1]!] = Number(m[2]) * 1024;
  }
  const total = kv.MemTotal ?? 0;
  const available = kv.MemAvailable ?? (kv.MemFree ?? 0) + (kv.Buffers ?? 0) + (kv.Cached ?? 0);
  const swapTotal = kv.SwapTotal ?? 0;
  const swapFree = kv.SwapFree ?? 0;
  return {
    totalBytes: total,
    availableBytes: available,
    usedBytes: Math.max(0, total - available),
    swapTotalBytes: swapTotal,
    swapUsedBytes: Math.max(0, swapTotal - swapFree),
  };
}

export function parseLoadavg(text: string): [number, number, number] {
  const [a, b, c] = text.trim().split(/\s+/).map(Number);
  return [a ?? 0, b ?? 0, c ?? 0].map((x) => (Number.isFinite(x) ? x : 0)) as [
    number,
    number,
    number,
  ];
}

export function parseUptime(text: string): number {
  const n = Number(text.trim().split(/\s+/)[0]);
  return Number.isFinite(n) ? Math.floor(n) : 0;
}

export function parseNetDev(text: string): { rx: number; tx: number } {
  let rx = 0;
  let tx = 0;
  for (const line of text.split('\n')) {
    const m = /^\s*([^:\s]+):\s*(.*)$/.exec(line);
    if (!m || m[1] === 'lo') continue;
    const f = m[2]!.trim().split(/\s+/).map(Number);
    if (f.length < 9) continue;
    rx += f[0] ?? 0;
    tx += f[8] ?? 0;
  }
  return { rx, tx };
}

const PSEUDO_FS = new Set([
  'tmpfs',
  'devtmpfs',
  'squashfs',
  'proc',
  'sysfs',
  'efivarfs',
  'ramfs',
  'nsfs',
  'cgroup',
  'cgroup2',
  'autofs',
  'fuse.lxcfs',
  'devpts',
  'mqueue',
  'debugfs',
  'tracefs',
  'securityfs',
  'pstore',
  'bpf',
  'configfs',
  'fusectl',
  'hugetlbfs',
]);

export function parseDf(text: string): DiskStats[] {
  const out: DiskStats[] = [];
  const seen = new Set<string>();
  for (const line of text.split('\n').slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 7) continue;
    const [fs, type, blocks, used, avail] = f as [string, string, string, string, string];
    const mount = f.slice(6).join(' ');
    if (PSEUDO_FS.has(type)) continue;
    if (type === 'overlay' && mount !== '/') continue;
    if (/^\/(snap|var\/lib\/docker|run|proc|sys|dev)(\/|$)/.test(mount)) continue;
    if (seen.has(mount)) continue;
    seen.add(mount);
    const n = (s: string) => (Number.isFinite(Number(s)) ? Number(s) * 1024 : 0);
    out.push({ mount, fs, type, sizeBytes: n(blocks), usedBytes: n(used), availBytes: n(avail) });
  }
  return out;
}

export function parsePs(text: string, limit = 25): ProcStats[] {
  const out: ProcStats[] = [];
  for (const line of text.split('\n').slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 6) continue;
    const pid = Number(f[0]);
    if (!Number.isInteger(pid)) continue;
    out.push({
      pid,
      user: f[1]!,
      cpu: Number(f[2]) || 0,
      mem: Number(f[3]) || 0,
      elapsed: f[4]!,
      command: f.slice(5).join(' ').slice(0, 200),
    });
    if (out.length >= limit) break;
  }
  return out;
}
