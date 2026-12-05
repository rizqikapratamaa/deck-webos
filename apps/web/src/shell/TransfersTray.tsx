import { useState } from 'react';
import { ArrowUpFromLine, X } from 'lucide-react';
import { formatBytes } from '../lib/format';
import { useTransfers } from '../stores/transfers';
import styles from './MenuBar.module.css';

/** Menu bar button + popover listing uploads with progress and cancel. */
export function TransfersTray() {
  const items = useTransfers((s) => s.items);
  const cancel = useTransfers((s) => s.cancel);
  const clear = useTransfers((s) => s.clearFinished);
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  const active = items.filter((t) => t.status === 'running' || t.status === 'queued');
  const sent = active.reduce((a, t) => a + t.sent, 0);
  const total = active.reduce((a, t) => a + t.size, 0);
  const pct = total ? Math.round((sent / total) * 100) : 100;

  return (
    <div className={styles.popWrap}>
      <button
        type="button"
        className={`${styles.item} ${active.length ? styles.busy : ''}`}
        aria-expanded={open}
        aria-label={
          active.length ? `Uploads: ${active.length} in progress, ${pct}%` : 'Uploads finished'
        }
        onClick={() => setOpen(!open)}
      >
        <ArrowUpFromLine size={14} aria-hidden />
        {active.length > 0 && <span className="mono">{pct}%</span>}
      </button>
      {open && (
        <div className={styles.popover} role="region" aria-label="Uploads">
          <div className={styles.popHead}>
            <strong>Uploads</strong>
            <button type="button" className="btn btn-ghost" onClick={clear}>
              Clear finished
            </button>
          </div>
          <ul className={styles.transferList}>
            {items.map((t) => (
              <li key={t.id}>
                <div className={styles.transferRow}>
                  <span className={styles.transferName} title={`${t.dir}/${t.name}`}>
                    {t.name}
                  </span>
                  <span className="muted mono">
                    {t.status === 'running'
                      ? `${formatBytes(t.sent)} / ${formatBytes(t.size)}`
                      : t.status}
                  </span>
                  {(t.status === 'running' || t.status === 'queued') && (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Cancel ${t.name}`}
                      onClick={() => cancel(t.id)}
                    >
                      <X size={14} aria-hidden />
                    </button>
                  )}
                </div>
                {t.status === 'running' && (
                  <progress max={t.size || 1} value={t.sent} aria-label={`${t.name} progress`} />
                )}
                {t.error && <p className={styles.transferError}>{t.error}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
