import type { AuditRow } from '@deck/shared';

/** Filter form state. `from`/`to` are local calendar days (`YYYY-MM-DD`) from date inputs. */
export interface AuditFilters {
  action: string;
  result: '' | AuditRow['result'];
  q: string;
  from: string;
  to: string;
}

export const EMPTY_FILTERS: AuditFilters = { action: '', result: '', q: '', from: '', to: '' };

/** Local day boundary as an ISO timestamp (the server compares `ts` as ISO strings). */
function dayIso(day: string, endOfDay: boolean): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T${endOfDay ? '23:59:59.999' : '00:00:00'}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Query string for `GET /api/audit` and the CSV export (zAuditQuery). Omits empty filters. */
export function auditQuery(f: AuditFilters, page?: { page: number; pageSize: number }): string {
  const p = new URLSearchParams();
  const action = f.action.trim();
  const q = f.q.trim();
  if (action) p.set('action', action);
  if (f.result) p.set('result', f.result);
  if (q) p.set('q', q);
  const from = dayIso(f.from, false);
  const to = dayIso(f.to, true);
  if (from) p.set('from', from);
  if (to) p.set('to', to);
  if (page) {
    p.set('page', String(page.page));
    p.set('pageSize', String(page.pageSize));
  }
  return p.toString();
}

export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}
