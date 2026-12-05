import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, RotateCw } from 'lucide-react';
import {
  DOCKER_LOG_TAILS,
  type DockerContainer,
  type DockerLogs,
  type DockerStat,
} from '@deck/shared';
import { api } from '../../api/client';
import type { AppProps } from '../types';
import styles from './Docker.module.css';

const POLL_MS = 10_000;
// Colour and cursor escape sequences that apps write into their logs; shown as plain text.
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/**
 * Read-only Docker view (ADR-0100): containers from `docker ps -a` and `docker stats` over
 * Deck's SSH connection, refreshed every 10 s while the window is focused, and recent logs.
 */
export default function DockerApp({ active, mobile, signal }: AppProps) {
  const [list, setList] = useState<DockerContainer[] | null>(null);
  const [stats, setStats] = useState<Map<string, DockerStat>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(true);
  const [selected, setSelected] = useState<DockerContainer | null>(null);
  const [tick, setTick] = useState(0);

  const load = useCallback(() => {
    api<DockerContainer[]>('/api/docker/containers', { signal })
      .then((c) => {
        setList(c);
        setError(null);
      })
      .catch((e: Error) => e.name !== 'AbortError' && setError(e.message));
    api<DockerStat[]>('/api/docker/stats', { signal })
      .then((st) => setStats(new Map(st.map((x) => [x.id, x]))))
      .catch(() => undefined); // the list still shows without CPU and memory
  }, [signal]);

  useEffect(() => {
    if (!active || selected) return;
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), POLL_MS);
    return () => clearInterval(t);
  }, [active, selected, load, tick]);

  if (selected)
    return <Logs c={selected} signal={signal} mobile={mobile} onBack={() => setSelected(null)} />;

  const rows = (list ?? []).filter((c) => all || c.state === 'running');
  const running = (list ?? []).filter((c) => c.state === 'running').length;

  return (
    <div className={`${styles.root} ${mobile ? styles.mobile : ''}`}>
      <div className={styles.bar}>
        <span className={`${styles.grow} muted`} role="status">
          {list ? `${running} running, ${list.length} in total` : 'Loading…'}
        </span>
        <label className="muted">
          <input type="checkbox" checked={!all} onChange={(e) => setAll(!e.target.checked)} />{' '}
          Running only
        </label>
        <button
          type="button"
          className="icon-btn"
          aria-label="Refresh"
          title="Refresh"
          onClick={() => setTick((n) => n + 1)}
        >
          <RotateCw size={16} aria-hidden />
        </button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.tableWrap}>
        <table className={styles.table} aria-label="Containers">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col" className={styles.hideMobile}>
                Project
              </th>
              <th scope="col">State</th>
              <th scope="col" className={styles.hideMobile}>
                Status
              </th>
              <th scope="col" className={`${styles.num} ${styles.hideMobile}`}>
                CPU
              </th>
              <th scope="col" className={styles.hideMobile}>
                Memory
              </th>
              <th scope="col" className={styles.hideMobile}>
                Image
              </th>
              <th scope="col" className={styles.hideMobile}>
                Ports
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const st = stats.get(c.id);
              return (
                <tr key={c.id} onClick={() => setSelected(c)}>
                  <td>
                    <button
                      type="button"
                      className={styles.name}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelected(c);
                      }}
                      aria-label={`Logs of ${c.name}`}
                    >
                      {c.name}
                    </button>
                  </td>
                  <td className={styles.hideMobile}>{c.project || '—'}</td>
                  <td>
                    <span className={styles.state} data-state={c.state}>
                      {c.state}
                    </span>
                  </td>
                  <td className={`muted ${styles.hideMobile}`}>{c.status}</td>
                  <td className={`mono ${styles.num} ${styles.hideMobile}`}>{st?.cpu ?? ''}</td>
                  <td className={`mono ${styles.hideMobile}`}>{st?.mem ?? ''}</td>
                  <td className={`mono ${styles.hideMobile}`}>{c.image}</td>
                  <td className={`mono ${styles.ports} ${styles.hideMobile}`} title={c.ports}>
                    {c.ports}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {list && rows.length === 0 && <p className="muted">No containers.</p>}
      </div>
    </div>
  );
}

function Logs({
  c,
  signal,
  mobile,
  onBack,
}: {
  c: DockerContainer;
  signal: AbortSignal;
  mobile: boolean;
  onBack: () => void;
}) {
  const [tail, setTail] = useState<number>(500);
  const [logs, setLogs] = useState<DockerLogs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const pre = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const ctl = new AbortController();
    setError(null);
    api<DockerLogs>(`/api/docker/logs?id=${c.id}&tail=${tail}`, {
      signal: AbortSignal.any([signal, ctl.signal]),
    })
      .then(setLogs)
      .catch((e: Error) => e.name !== 'AbortError' && setError(e.message));
    return () => ctl.abort();
  }, [c.id, tail, tick, signal]);

  // Newest lines are at the bottom.
  useLayoutEffect(() => {
    if (pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [logs]);

  return (
    <div className={`${styles.root} ${mobile ? styles.mobile : ''}`}>
      <div className={styles.bar}>
        <button type="button" className="icon-btn" aria-label="Back to containers" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden />
        </button>
        <strong className={styles.grow}>{c.name}</strong>
        <label className="muted">
          Lines{' '}
          <select value={tail} onChange={(e) => setTail(Number(e.target.value))}>
            {DOCKER_LOG_TAILS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="icon-btn"
          aria-label="Refresh logs"
          title="Refresh"
          onClick={() => setTick((n) => n + 1)}
        >
          <RotateCw size={16} aria-hidden />
        </button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <pre ref={pre} className={styles.logs} aria-label={`Logs of ${c.name}`} tabIndex={0}>
        {logs ? logs.text.replace(ANSI, '') || '(no output)' : 'Loading…'}
        {logs?.truncated && '\n[output cut at 2 MiB]'}
      </pre>
    </div>
  );
}
