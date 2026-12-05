import type { MonitorFrame, MonitorServerMessage } from '@deck/shared';
import type { SshManager } from '../ssh/connection.js';
import {
  cpuPercent,
  MONITOR_COMMAND,
  parseDf,
  parseLoadavg,
  parseMeminfo,
  parseNetDev,
  parseProcStat,
  parsePs,
  parseUptime,
  splitSections,
  type CpuTimes,
} from './parsers.js';

type Listener = (m: MonitorServerMessage) => void;

/** Polls the host only while at least one subscriber exists (ADR-0009). */
export class MonitorPoller {
  private listeners = new Set<Listener>();
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private prev: {
    ts: number;
    cpu: { total: CpuTimes; cores: CpuTimes[] } | null;
    net: { rx: number; tx: number };
  } | null = null;

  constructor(
    private readonly ssh: SshManager,
    private readonly intervalMs = 2000,
  ) {}

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    if (!this.timer) {
      this.prev = null;
      void this.tick();
      this.timer = setInterval(() => void this.tick(), this.intervalMs);
    }
    return () => {
      this.listeners.delete(l);
      if (this.listeners.size === 0 && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  get active(): boolean {
    return this.timer !== null;
  }

  private emit(m: MonitorServerMessage) {
    for (const l of this.listeners) l(m);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.ssh.execConstant(MONITOR_COMMAND, {
        timeoutMs: 5000,
        maxBytes: 1024 * 1024,
      });
      this.emit(this.frame(r.stdout.toString('utf8'), Date.now()));
    } catch {
      this.emit({ t: 'error', message: 'Could not read system stats from the server' });
    } finally {
      this.running = false;
    }
  }

  frame(text: string, ts: number): MonitorFrame {
    const s = splitSections(text);
    const cpuNow = parseProcStat(s.stat ?? '');
    const netNow = parseNetDev(s['net/dev'] ?? '');
    const prev = this.prev;
    let cpu: MonitorFrame['cpu'] = null;
    let net: MonitorFrame['net'] = null;
    if (prev && cpuNow && prev.cpu) {
      cpu = {
        total: cpuPercent(prev.cpu.total, cpuNow.total),
        cores: cpuNow.cores.map((c, i) =>
          prev.cpu!.cores[i] ? cpuPercent(prev.cpu!.cores[i]!, c) : 0,
        ),
      };
    }
    if (prev) {
      const dt = (ts - prev.ts) / 1000;
      if (dt > 0) {
        net = {
          rxBytesPerSec: Math.max(0, Math.round((netNow.rx - prev.net.rx) / dt)),
          txBytesPerSec: Math.max(0, Math.round((netNow.tx - prev.net.tx) / dt)),
        };
      }
    }
    this.prev = { ts, cpu: cpuNow, net: netNow };
    return {
      t: 'frame',
      ts,
      uptimeSec: parseUptime(s.uptime ?? ''),
      load: parseLoadavg(s.loadavg ?? ''),
      cpu,
      mem: parseMeminfo(s.meminfo ?? ''),
      disks: parseDf(s.df ?? ''),
      net,
      procs: parsePs(s.ps ?? ''),
    };
  }
}
