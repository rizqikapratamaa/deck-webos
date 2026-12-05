import type { AuditRow } from '@deck/shared';
import { Dialog } from '../../shell/Dialog';
import styles from './Audit.module.css';

export const localTime = (ts: string) => new Date(ts).toLocaleString();

export function ResultBadge({ result }: { result: AuditRow['result'] }) {
  return (
    <span className={styles.badge} data-result={result}>
      {result}
    </span>
  );
}

/** All fields of one audit event; `detail` is pretty-printed JSON rendered as text. */
export function AuditDetail({ row, onClose }: { row: AuditRow; onClose: () => void }) {
  const fields: [string, string | null, boolean][] = [
    ['Sequence id', `#${row.id}`, true],
    ['Time', `${localTime(row.ts)} (${row.ts})`, false],
    ['Action', row.action, true],
    ['User', row.user, false],
    ['IP', row.ip, true],
    ['User agent', row.ua, false],
    ['Target', row.target, true],
    ['Hash', row.hash, true],
  ];
  return (
    <Dialog title={`Audit event #${row.id}`} onClose={onClose} width={640}>
      <dl className={styles.dl}>
        {fields.map(([k, v, mono]) => (
          <div key={k} className={styles.dlRow}>
            <dt>{k}</dt>
            <dd className={mono ? 'mono' : undefined}>{v ?? '—'}</dd>
          </div>
        ))}
        <div className={styles.dlRow}>
          <dt>Result</dt>
          <dd>
            <ResultBadge result={row.result} />
          </dd>
        </div>
      </dl>
      <h3 className={styles.h3}>Detail</h3>
      <pre className={styles.pre}>{row.detail ? JSON.stringify(row.detail, null, 2) : '—'}</pre>
    </Dialog>
  );
}
