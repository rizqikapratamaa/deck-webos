import { useCallback, useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';
import type { CleanupResult, CleanupState } from '@deck/shared';
import { api } from '../../api/client';
import { formatBytes } from '../../lib/format';
import { toast } from '../../stores/toasts';
import { ConfirmDialog } from '../../shell/Dialog';
import type { AppProps } from '../types';
import styles from './Cleanup.module.css';

type Target = 'images' | 'build-cache';

const TARGETS: { id: Target; type: string; label: string; note: string }[] = [
  {
    id: 'images',
    type: 'Images',
    label: 'Unused images',
    note: 'Images no container uses. Docker pulls or builds them again when needed.',
  },
  {
    id: 'build-cache',
    type: 'Build Cache',
    label: 'Build cache',
    note: 'Layers kept from earlier builds. The next build of each image is slower.',
  },
];

/** Cleanup (ADR-0024): disk use of `/` and what Docker can free; pruning needs sudo mode. */
export default function CleanupApp({ mobile, signal }: AppProps) {
  const [state, setState] = useState<CleanupState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<(typeof TARGETS)[number] | null>(null);
  const [busy, setBusy] = useState<Target | null>(null);

  const load = useCallback(() => {
    setError(null);
    api<CleanupState>('/api/cleanup', { signal })
      .then(setState)
      .catch((e: Error) => e.name !== 'AbortError' && setError(e.message));
  }, [signal]);

  useEffect(load, [load]);

  const prune = async (t: Target) => {
    setConfirm(null);
    setBusy(t);
    try {
      const r = await api<CleanupResult>(`/api/cleanup/${t}`, { method: 'POST', signal });
      toast.ok(`Freed ${r.reclaimed}`);
    } catch (e) {
      toast.fail(e);
    } finally {
      setBusy(null);
      load();
    }
  };

  const disk = state?.disk;
  return (
    <div className={`${styles.root} ${mobile ? styles.mobile : ''}`}>
      <div className={styles.bar}>
        <span className={`${styles.grow} muted`} role="status">
          {disk
            ? `Disk /: ${formatBytes(disk.used)} used of ${formatBytes(disk.size)}, ${formatBytes(disk.avail)} free`
            : 'Loading…'}
        </span>
        <button
          type="button"
          className="icon-btn"
          aria-label="Refresh"
          title="Refresh"
          onClick={load}
        >
          <RotateCw size={16} aria-hidden />
        </button>
      </div>
      {disk && (
        <div className={styles.meter} aria-hidden>
          <div style={{ width: `${(disk.used / disk.size) * 100}%` }} />
        </div>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <ul className={styles.list} aria-label="What can be freed">
        {TARGETS.map((t) => {
          const row = state?.docker.find((r) => r.type === t.type);
          return (
            <li key={t.id} className={styles.item}>
              <div className={styles.grow}>
                <strong>{t.label}</strong>
                <p className="muted">{t.note}</p>
                <p className="muted">
                  {row ? `${row.reclaimable} can be freed (${row.size} in total)` : '…'}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-danger"
                disabled={!row || busy !== null}
                onClick={() => setConfirm(t)}
              >
                {busy === t.id ? 'Cleaning…' : 'Clean'}
              </button>
            </li>
          );
        })}
      </ul>
      {confirm && (
        <ConfirmDialog
          title={`Clean ${confirm.label.toLowerCase()}?`}
          message={`${confirm.note} This cannot be undone.`}
          confirmLabel="Clean"
          danger
          onConfirm={() => void prune(confirm.id)}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
