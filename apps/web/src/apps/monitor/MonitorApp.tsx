import { useEffect, useState } from 'react';
import type { MonitorFrame, MonitorServerMessage } from '@deck/shared';
import type { AppProps } from '../types';
import { wsUrl } from '../../api/client';
import { useAuth } from '../../stores/auth';
import { useNow } from '../../lib/hooks';
import { formatBytes, formatUptime } from '../../lib/format';
import {
  addFrame,
  emptyHistory,
  level,
  percent,
  sortProcs,
  sparkPoints,
  type History,
  type SortKey,
} from './logic';
import styles from './Monitor.module.css';

type Conn =
  { kind: 'connecting' } | { kind: 'live' } | { kind: 'waiting'; at: number } | { kind: 'paused' };

const backoff = (attempt: number) => Math.min(30_000, 1000 * 2 ** attempt);

/** System monitor (ADR-0009): live frames over WS /api/monitor, history kept in the window only. */
export default function MonitorApp({ win, mobile, signal }: AppProps) {
  const [frame, setFrame] = useState<MonitorFrame | null>(null);
  const [hist, setHist] = useState<History>(emptyHistory);
  const [conn, setConn] = useState<Conn>({ kind: 'connecting' });
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const pageHidden = usePageHidden();
  const authed = useAuth((s) => s.status === 'ok');
  // The server polls only while someone listens: hang up when nobody can see the window.
  const paused = pageHidden || win.minimized || !authed;

  useEffect(() => {
    if (paused) {
      setConn({ kind: 'paused' });
      return;
    }
    let ws: WebSocket | null = null;
    let stopped = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      setConn({ kind: 'connecting' });
      const s = new WebSocket(wsUrl('/api/monitor'));
      ws = s;
      s.onmessage = (e) => {
        let m: MonitorServerMessage;
        try {
          m = JSON.parse(e.data as string) as MonitorServerMessage;
        } catch {
          return;
        }
        if (m.t === 'error') return setError(m.message);
        attempt = 0;
        setConn({ kind: 'live' });
        setError(null);
        setFrame(m);
        setHist((h) => addFrame(h, m));
      };
      s.onclose = (e) => {
        if (stopped || ws !== s) return;
        // 4401: the Deck session ended; refreshing flips the UI to the lock screen,
        // which pauses this effect until the user unlocks.
        if (e.code === 4401) void useAuth.getState().refresh();
        const delay = backoff(attempt++);
        setConn({ kind: 'waiting', at: Date.now() + delay });
        retry = setTimeout(connect, delay);
      };
    };
    connect();
    const stop = () => {
      stopped = true;
      clearTimeout(retry);
      ws?.close();
    };
    signal.addEventListener('abort', stop);
    return () => {
      signal.removeEventListener('abort', stop);
      stop();
    };
  }, [paused, signal, retryKey]);

  return (
    <div className={`${styles.root} ${mobile ? styles.mobile : ''}`}>
      <header className={styles.head}>
        <Stat label="Uptime" value={frame ? formatUptime(frame.uptimeSec) : '—'} />
        <Stat
          label="Load (1, 5, 15 min)"
          value={frame ? frame.load.map((l) => l.toFixed(2)).join('  ') : '—'}
        />
        <div className={styles.status} role="status">
          <ConnLabel conn={conn} />
          {conn.kind === 'waiting' && (
            <button type="button" className="btn" onClick={() => setRetryKey((k) => k + 1)}>
              Retry now
            </button>
          )}
        </div>
      </header>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {!frame ? (
        <p className={`muted ${styles.wait}`}>Waiting for the first sample…</p>
      ) : (
        <>
          <div className={styles.grid}>
            <CpuCard frame={frame} hist={hist} />
            <MemCard frame={frame} hist={hist} />
            <NetCard frame={frame} hist={hist} />
          </div>
          <Disks frame={frame} />
          <Procs frame={frame} />
        </>
      )}
    </div>
  );
}

function usePageHidden(): boolean {
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return hidden;
}

function ConnLabel({ conn }: { conn: Conn }) {
  const now = useNow(500);
  const text =
    conn.kind === 'live'
      ? 'Live'
      : conn.kind === 'connecting'
        ? 'Connecting…'
        : conn.kind === 'paused'
          ? 'Paused'
          : `Disconnected — retrying in ${Math.max(0, Math.ceil((conn.at - now) / 1000))} s`;
  return (
    <span className={styles.conn} data-kind={conn.kind}>
      <span className={styles.dot} aria-hidden />
      {text}
    </span>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.stat}>
      <span className={styles.statLabel}>{label}</span>
      <span className={`mono ${styles.statValue}`}>{value}</span>
    </div>
  );
}

function Spark({ values, max }: { values: number[]; max?: number }) {
  return (
    <svg className={styles.spark} viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden>
      <polyline points={sparkPoints(values, 120, 32, max)} />
    </svg>
  );
}

function Bar({ pct, label }: { pct: number; label: string }) {
  return (
    <div
      className={styles.bar}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
    >
      <span style={{ width: `${pct}%` }} data-level={level(pct)} />
    </div>
  );
}

const pctText = (p: number) => `${p.toFixed(1)}%`;

function CpuCard({ frame, hist }: { frame: MonitorFrame; hist: History }) {
  const cpu = frame.cpu;
  return (
    <section className={styles.card} aria-labelledby="mon-cpu">
      <h3 id="mon-cpu" className={styles.cardTitle}>
        CPU{cpu ? ` · ${cpu.cores.length} cores` : ''}
      </h3>
      {!cpu ? (
        <p className="muted">Measuring…</p>
      ) : (
        <>
          <div className={styles.big}>{pctText(cpu.total)}</div>
          <Spark values={hist.cpu} max={100} />
          <div className={styles.cores} role="list" aria-label="Per core usage">
            {cpu.cores.map((c, i) => (
              <div key={i} className={styles.core} role="listitem">
                <div
                  className={styles.coreBar}
                  role="meter"
                  aria-label={`Core ${i}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(c)}
                >
                  <span style={{ height: `${Math.min(100, c)}%` }} data-level={level(c)} />
                </div>
                <span className={styles.coreNum} aria-hidden>
                  {Math.round(c)}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function MemCard({ frame, hist }: { frame: MonitorFrame; hist: History }) {
  const m = frame.mem;
  const memPct = percent(m.usedBytes, m.totalBytes);
  const swapPct = percent(m.swapUsedBytes, m.swapTotalBytes);
  return (
    <section className={styles.card} aria-labelledby="mon-mem">
      <h3 id="mon-mem" className={styles.cardTitle}>
        Memory
      </h3>
      <div className={styles.row}>
        <span className="mono">
          {formatBytes(m.usedBytes)} / {formatBytes(m.totalBytes)}
        </span>
        <span className="mono">{pctText(memPct)}</span>
      </div>
      <Bar pct={memPct} label="Memory used" />
      <Spark values={hist.mem} max={100} />
      <h3 className={styles.cardTitle}>Swap</h3>
      {m.swapTotalBytes === 0 ? (
        <p className="muted">No swap</p>
      ) : (
        <>
          <div className={styles.row}>
            <span className="mono">
              {formatBytes(m.swapUsedBytes)} / {formatBytes(m.swapTotalBytes)}
            </span>
            <span className="mono">{pctText(swapPct)}</span>
          </div>
          <Bar pct={swapPct} label="Swap used" />
          <Spark values={hist.swap} max={100} />
        </>
      )}
    </section>
  );
}

function NetCard({ frame, hist }: { frame: MonitorFrame; hist: History }) {
  const n = frame.net;
  const max = Math.max(1, ...hist.rx, ...hist.tx);
  return (
    <section className={styles.card} aria-labelledby="mon-net">
      <h3 id="mon-net" className={styles.cardTitle}>
        Network
      </h3>
      {!n ? (
        <p className="muted">Measuring…</p>
      ) : (
        <>
          <div className={styles.row}>
            <span>Receive</span>
            <span className="mono">{formatBytes(n.rxBytesPerSec)}/s</span>
          </div>
          <Spark values={hist.rx} max={max} />
          <div className={styles.row}>
            <span>Send</span>
            <span className="mono">{formatBytes(n.txBytesPerSec)}/s</span>
          </div>
          <Spark values={hist.tx} max={max} />
        </>
      )}
    </section>
  );
}

function Disks({ frame }: { frame: MonitorFrame }) {
  return (
    <section className={styles.card} aria-labelledby="mon-disks">
      <h3 id="mon-disks" className={styles.cardTitle}>
        Disks
      </h3>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Mount</th>
              <th scope="col">Filesystem</th>
              <th scope="col">Type</th>
              <th scope="col" className={styles.num}>
                Size
              </th>
              <th scope="col" className={styles.num}>
                Used
              </th>
              <th scope="col" className={styles.num}>
                Avail
              </th>
              <th scope="col">Use</th>
            </tr>
          </thead>
          <tbody>
            {frame.disks.map((d) => {
              // Like df: share of the space usable by non-root users.
              const p = percent(d.usedBytes, d.usedBytes + d.availBytes);
              return (
                <tr key={d.mount}>
                  <td className="mono">{d.mount}</td>
                  <td className="mono">{d.fs}</td>
                  <td>{d.type}</td>
                  <td className={styles.num}>{formatBytes(d.sizeBytes)}</td>
                  <td className={styles.num}>{formatBytes(d.usedBytes)}</td>
                  <td className={styles.num}>{formatBytes(d.availBytes)}</td>
                  <td>
                    <div className={styles.use}>
                      <Bar pct={p} label={`${d.mount} used`} />
                      <span className="mono">{Math.round(p)}%</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Procs({ frame }: { frame: MonitorFrame }) {
  const [sort, setSort] = useState<SortKey>('cpu');
  const [filter, setFilter] = useState('');
  const rows = sortProcs(frame.procs, sort, filter);
  const sortHead = (key: SortKey, label: string) => (
    <th scope="col" className={styles.num} aria-sort={sort === key ? 'descending' : 'none'}>
      <button
        type="button"
        className={styles.sortBtn}
        aria-pressed={sort === key}
        onClick={() => setSort(key)}
      >
        {label}
        {sort === key ? ' ↓' : ''}
      </button>
    </th>
  );
  return (
    <section className={styles.card} aria-labelledby="mon-procs">
      <div className={styles.procHead}>
        <h3 id="mon-procs" className={styles.cardTitle}>
          Top processes
        </h3>
        <input
          className={`input ${styles.filter}`}
          type="search"
          placeholder="Filter by command, user or pid"
          aria-label="Filter processes"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col" className={styles.num}>
                PID
              </th>
              <th scope="col">User</th>
              {sortHead('cpu', 'CPU %')}
              {sortHead('mem', 'Mem %')}
              <th scope="col">Elapsed</th>
              <th scope="col">Command</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.pid}>
                <td className={`mono ${styles.num}`}>{p.pid}</td>
                <td>{p.user}</td>
                <td className={`mono ${styles.num}`}>{p.cpu.toFixed(1)}</td>
                <td className={`mono ${styles.num}`}>{p.mem.toFixed(1)}</td>
                <td className="mono">{p.elapsed}</td>
                <td className={`mono ${styles.cmd}`}>{p.command}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  No matching processes.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
