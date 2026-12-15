/** WebSocket protocol types (ADR-0008, ADR-0009, ADR-0025). Terminal data travels in binary frames. */

import type { ScreenSignal } from './api.js';

export type TermClientControl = { t: 'resize'; cols: number; rows: number } | { t: 'ping' };

export type TermServerControl =
  | { t: 'ready'; persistent: boolean }
  | { t: 'notice'; message: string }
  | { t: 'exit'; reason: string }
  | { t: 'pong' };

export interface CpuStats {
  total: number;
  cores: number[];
}

export interface MemStats {
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
}

export interface DiskStats {
  mount: string;
  fs: string;
  type: string;
  sizeBytes: number;
  usedBytes: number;
  availBytes: number;
}

export interface NetStats {
  rxBytesPerSec: number;
  txBytesPerSec: number;
}

export interface ProcStats {
  pid: number;
  user: string;
  cpu: number;
  mem: number;
  elapsed: string;
  command: string;
}

export interface MonitorFrame {
  t: 'frame';
  ts: number;
  uptimeSec: number;
  load: [number, number, number];
  cpu: CpuStats | null;
  mem: MemStats;
  disks: DiskStats[];
  net: NetStats | null;
  procs: ProcStats[];
}

export type MonitorServerMessage = MonitorFrame | { t: 'error'; message: string };

/** Second Screen relay (ADR-0025): `join`/`leave` go to the sharer, `idle` to viewers. */
export type ScreenServerMessage =
  | { t: 'join'; id: string }
  | { t: 'leave'; id: string }
  | { t: 'idle' }
  | { t: 'signal'; from?: string; data: ScreenSignal };
