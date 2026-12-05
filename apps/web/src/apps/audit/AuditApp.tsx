import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { AuditPage, AuditRow, AuditVerifyResult } from '@deck/shared';
import { api, download } from '../../api/client';
import { toast } from '../../stores/toasts';
import type { AppProps } from '../types';
import { AuditDetail, localTime, ResultBadge } from './AuditDetail';
import { auditQuery, EMPTY_FILTERS, pageCount, type AuditFilters } from './logic';
import styles from './Audit.module.css';

const PAGE_SIZES = [25, 50, 100, 200];

type Verify = { running: true } | { running: false; r: AuditVerifyResult; at: number };

/** Audit log (ADR-0010): filterable, paginated, newest first, CSV export and chain verification. */
export default function AuditApp({ signal, mobile }: AppProps) {
  const [draft, setDraft] = useState<AuditFilters>(EMPTY_FILTERS);
  const [filters, setFilters] = useState<AuditFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<AuditPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AuditRow | null>(null);
  const [verify, setVerify] = useState<Verify | null>(null);

  const qs = auditQuery(filters, { page, pageSize });
  useEffect(() => {
    const ctl = new AbortController();
    const s = AbortSignal.any([signal, ctl.signal]);
    setLoading(true);
    api<AuditPage>(`/api/audit?${qs}`, { signal: s })
      .then((d) => {
        // The log may have shrunk (retention) under the current page.
        if (d.rows.length === 0 && d.page > 1) setPage(pageCount(d.total, d.pageSize));
        setData(d);
        setError(null);
      })
      .catch((e: Error) => {
        if (e.name !== 'AbortError') setError(e.message);
      })
      .finally(() => {
        if (!s.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, [qs, reload, signal]);

  const apply = (e: FormEvent) => {
    e.preventDefault();
    setFilters(draft);
    setPage(1);
  };
  const clear = () => {
    setDraft(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
    setPage(1);
  };
  const set = (k: keyof AuditFilters) => (e: { target: { value: string } }) =>
    setDraft({ ...draft, [k]: e.target.value });

  const runVerify = () => {
    setVerify({ running: true });
    api<AuditVerifyResult>('/api/audit/verify', { method: 'POST', signal }).then(
      (r) => {
        setVerify({ running: false, r, at: Date.now() });
        setReload((n) => n + 1); // verification itself is audited
      },
      (e) => {
        setVerify(null);
        toast.fail(e);
      },
    );
  };

  const pages = data ? pageCount(data.total, data.pageSize) : 1;
  const rows = data?.rows ?? [];

  const form = (
    <form className={styles.filters} onSubmit={apply} aria-label="Filter events">
      <div className="field">
        <label htmlFor="audit-action">Action starts with</label>
        <input
          id="audit-action"
          className="input"
          value={draft.action}
          onChange={set('action')}
          placeholder="e.g. fs. or auth.login"
          maxLength={64}
          spellCheck={false}
          autoCapitalize="off"
        />
      </div>
      <div className="field">
        <label htmlFor="audit-result">Result</label>
        <select id="audit-result" className="input" value={draft.result} onChange={set('result')}>
          <option value="">Any</option>
          <option value="ok">ok</option>
          <option value="fail">fail</option>
          <option value="deny">deny</option>
        </select>
      </div>
      <div className={`field ${styles.grow}`}>
        <label htmlFor="audit-q">Search user, IP, target, detail</label>
        <input
          id="audit-q"
          className="input"
          type="search"
          value={draft.q}
          onChange={set('q')}
          maxLength={200}
          spellCheck={false}
          autoCapitalize="off"
        />
      </div>
      <div className="field">
        <label htmlFor="audit-from">From</label>
        <input
          id="audit-from"
          className="input"
          type="date"
          value={draft.from}
          onChange={set('from')}
        />
      </div>
      <div className="field">
        <label htmlFor="audit-to">To</label>
        <input id="audit-to" className="input" type="date" value={draft.to} onChange={set('to')} />
      </div>
      <div className={styles.formButtons}>
        <button type="submit" className="btn btn-primary">
          Apply
        </button>
        <button type="button" className="btn" onClick={clear}>
          Clear
        </button>
      </div>
    </form>
  );

  let body: ReactNode;
  if (error && !data) body = <p className={styles.empty}>{error}</p>;
  else if (!data) body = <p className={styles.empty}>Loading…</p>;
  else if (rows.length === 0) body = <p className={styles.empty}>No events match these filters.</p>;
  else if (mobile)
    body = (
      <ul className={styles.cards} aria-label="Audit events">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" className={styles.card} onClick={() => setSelected(r)}>
              <span className={styles.cardHead}>
                <span className={`mono ${styles.action}`}>{r.action}</span>
                <ResultBadge result={r.result} />
              </span>
              <span className="muted">{localTime(r.ts)}</span>
              <span className="muted">
                {r.user ?? '—'} · <span className="mono">{r.ip ?? '—'}</span>
              </span>
              {r.target && <span className={`mono ${styles.ellipsis}`}>{r.target}</span>}
            </button>
          </li>
        ))}
      </ul>
    );
  else
    body = (
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Action</th>
            <th scope="col">User</th>
            <th scope="col">IP</th>
            <th scope="col">Target</th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              tabIndex={0}
              aria-label={`Event ${r.id}: ${r.action}, ${r.result}. Press Enter for details.`}
              onClick={() => setSelected(r)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelected(r);
                }
              }}
            >
              <td className={styles.nowrap}>{localTime(r.ts)}</td>
              <td className="mono">{r.action}</td>
              <td>{r.user ?? '—'}</td>
              <td className="mono">{r.ip ?? '—'}</td>
              <td className={`mono ${styles.ellipsis}`} title={r.target ?? undefined}>
                {r.target ?? ''}
              </td>
              <td>
                <ResultBadge result={r.result} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );

  return (
    <div className={styles.app} data-mobile={mobile || undefined}>
      <div className={styles.toolbar}>
        <button
          type="button"
          className="btn"
          onClick={() => setReload((n) => n + 1)}
          disabled={loading}
          aria-label="Refresh"
        >
          <RefreshCw size={14} aria-hidden />
          {!mobile && 'Refresh'}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => download(`/api/audit/export.csv?${auditQuery(filters)}`)}
          aria-label="Export CSV with the current filters"
        >
          <Download size={14} aria-hidden />
          Export CSV
        </button>
        <button type="button" className="btn" onClick={runVerify} disabled={verify?.running}>
          <ShieldCheck size={14} aria-hidden />
          {verify?.running ? 'Verifying…' : 'Verify chain'}
        </button>
        {error && data && (
          <span className={styles.err} role="alert">
            {error}
          </span>
        )}
      </div>

      {mobile ? (
        <details className={styles.details}>
          <summary>Filters</summary>
          {form}
        </details>
      ) : (
        form
      )}

      {verify && !verify.running && (
        <div className={styles.verify} data-ok={verify.r.ok} role="status">
          {verify.r.ok ? (
            <ShieldCheck size={20} aria-hidden />
          ) : (
            <ShieldAlert size={20} aria-hidden />
          )}
          <div className={styles.verifyText}>
            <strong>{verify.r.ok ? 'Hash chain intact' : 'Hash chain broken'}</strong>
            <span>
              {verify.r.ok
                ? `${verify.r.checked} rows verified.`
                : `First bad row: ${verify.r.firstBadId === null ? 'unknown' : `#${verify.r.firstBadId}`}. ${verify.r.reason ?? ''} ${verify.r.checked} rows verified before it.`}
            </span>
            <span className="muted">
              {verify.r.prunedThrough === null
                ? 'Checked from the first row'
                : `Checked from the retention checkpoint after row #${verify.r.prunedThrough}`}{' '}
              at {new Date(verify.at).toLocaleTimeString()}.
            </span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setVerify(null)}
            aria-label="Dismiss verification result"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}

      <div className={styles.list} aria-busy={loading}>
        {body}
      </div>

      <div className={styles.pager}>
        <span className="muted">
          {data ? `${data.total} events · page ${data.page} of ${pages}` : ''}
        </span>
        <span className={styles.pagerButtons}>
          <label className="sr-only" htmlFor="audit-size">
            Rows per page
          </label>
          <select
            id="audit-size"
            className={`input ${styles.size}`}
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n} / page
              </option>
            ))}
          </select>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setPage(1)}
            disabled={page <= 1}
            aria-label="First page"
          >
            <ChevronFirst size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setPage(page - 1)}
            disabled={page <= 1}
            aria-label="Previous page"
          >
            <ChevronLeft size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setPage(page + 1)}
            disabled={page >= pages}
            aria-label="Next page"
          >
            <ChevronRight size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setPage(pages)}
            disabled={page >= pages}
            aria-label="Last page"
          >
            <ChevronLast size={16} aria-hidden />
          </button>
        </span>
      </div>

      {selected && <AuditDetail row={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
