import { createHash } from 'node:crypto';
import type { AuditPage, AuditQuery, AuditRow, AuditVerifyResult } from '@deck/shared';
import type { Db } from '../db/db.js';

/**
 * Append-only audit log with a hash chain (ADR-0010):
 *   hash = sha256(prev_hash || canonical_json(row))
 * Pruning keeps verifiability by recording a checkpoint with the last pruned hash.
 * Never put file contents, terminal data or secrets in `detail`; known secret-looking
 * keys are redacted defensively.
 */

export type AuditResult = 'ok' | 'fail' | 'deny';

export interface AuditEvent {
  action: string;
  result?: AuditResult;
  user?: string | null;
  ip?: string | null;
  ua?: string | null;
  target?: string | null;
  detail?: Record<string, unknown> | null;
}

export const GENESIS_HASH = '0'.repeat(64);
const SECRET_KEY = /pass|secret|token|cookie|authorization|private|ticket|key$/i;

export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}

export function redact(
  detail: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!detail) return null;
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 4 || v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.slice(0, 100).map((x) => walk(x, depth + 1));
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      out[k] = SECRET_KEY.test(k) ? '[redacted]' : walk(x, depth + 1);
    }
    return out;
  };
  return walk(detail, 0) as Record<string, unknown>;
}

interface DbRow {
  id: number;
  ts: string;
  user: string | null;
  ip: string | null;
  ua: string | null;
  action: string;
  target: string | null;
  detail: string | null;
  result: AuditResult;
  prev_hash: string;
  hash: string;
}

function rowHash(prev: string, r: Omit<DbRow, 'prev_hash' | 'hash'>): string {
  const body = canonicalJson({
    id: r.id,
    ts: r.ts,
    user: r.user,
    ip: r.ip,
    ua: r.ua,
    action: r.action,
    target: r.target,
    detail: r.detail === null ? null : JSON.parse(r.detail),
    result: r.result,
  });
  return createHash('sha256').update(prev).update(body).digest('hex');
}

function toApi(r: DbRow): AuditRow {
  return {
    id: r.id,
    ts: r.ts,
    user: r.user,
    ip: r.ip,
    ua: r.ua,
    action: r.action,
    target: r.target,
    detail: r.detail ? (JSON.parse(r.detail) as Record<string, unknown>) : null,
    result: r.result,
    hash: r.hash,
  };
}

export class AuditLog {
  private readonly appendTx: (e: AuditEvent) => AuditRow;

  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {
    const lastRow = db.prepare('SELECT hash FROM audit ORDER BY id DESC LIMIT 1');
    const lastCheckpoint = db.prepare(
      'SELECT last_hash FROM audit_checkpoints ORDER BY id DESC LIMIT 1',
    );
    const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'audit'");
    const insert = db.prepare(
      `INSERT INTO audit (id, ts, user, ip, ua, action, target, detail, result, prev_hash, hash)
       VALUES (@id, @ts, @user, @ip, @ua, @action, @target, @detail, @result, @prev_hash, @hash)`,
    );
    this.appendTx = db.transaction((e: AuditEvent) => {
      const prev =
        (lastRow.get() as { hash: string } | undefined)?.hash ??
        (lastCheckpoint.get() as { last_hash: string } | undefined)?.last_hash ??
        GENESIS_HASH;
      const id = ((seq.get() as { seq: number } | undefined)?.seq ?? 0) + 1;
      const detail = redact(e.detail);
      const row = {
        id,
        ts: this.now().toISOString(),
        user: e.user ?? null,
        ip: e.ip ?? null,
        ua: e.ua ? e.ua.slice(0, 256) : null,
        action: e.action,
        target: e.target ?? null,
        detail: detail ? JSON.stringify(detail) : null,
        result: e.result ?? 'ok',
      };
      const hash = rowHash(prev, row);
      insert.run({ ...row, prev_hash: prev, hash });
      return toApi({ ...row, prev_hash: prev, hash });
    });
  }

  append(e: AuditEvent): AuditRow {
    return this.appendTx(e);
  }

  verify(): AuditVerifyResult {
    const cp = this.db
      .prepare('SELECT pruned_through, last_hash FROM audit_checkpoints ORDER BY id DESC LIMIT 1')
      .get() as { pruned_through: number; last_hash: string } | undefined;
    let prev = cp?.last_hash ?? GENESIS_HASH;
    let expectedId = (cp?.pruned_through ?? 0) + 1;
    let checked = 0;
    const prunedThrough = cp?.pruned_through ?? null;
    const fail = (id: number | null, reason: string): AuditVerifyResult => ({
      ok: false,
      checked,
      firstBadId: id,
      reason,
      prunedThrough,
    });
    for (const r of this.db
      .prepare('SELECT * FROM audit ORDER BY id ASC')
      .iterate() as Iterable<DbRow>) {
      if (r.id !== expectedId) return fail(r.id, `row ${expectedId} is missing`);
      if (r.prev_hash !== prev) return fail(r.id, 'prev_hash does not link to the previous row');
      if (rowHash(prev, r) !== r.hash) return fail(r.id, 'row content does not match its hash');
      prev = r.hash;
      expectedId++;
      checked++;
    }
    const seq = (
      this.db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'audit'").get() as
        { seq: number } | undefined
    )?.seq;
    if (seq !== undefined && seq >= expectedId)
      return fail(expectedId, 'rows are missing at the end of the log');
    return { ok: true, checked, firstBadId: null, reason: null, prunedThrough };
  }

  /** Deletes rows older than `days`, keeping a checkpoint so the chain still verifies. */
  prune(days: number): number {
    const cutoff = new Date(this.now().getTime() - days * 86_400_000).toISOString();
    return this.db.transaction(() => {
      const last = this.db
        .prepare('SELECT id, hash FROM audit WHERE ts < ? ORDER BY id DESC LIMIT 1')
        .get(cutoff) as { id: number; hash: string } | undefined;
      if (!last) return 0;
      this.db
        .prepare('INSERT INTO audit_checkpoints (ts, pruned_through, last_hash) VALUES (?, ?, ?)')
        .run(this.now().toISOString(), last.id, last.hash);
      return this.db.prepare('DELETE FROM audit WHERE id <= ?').run(last.id).changes;
    })();
  }

  private where(q: AuditQuery): { sql: string; params: unknown[] } {
    const parts: string[] = [];
    const params: unknown[] = [];
    if (q.action) {
      parts.push("action LIKE ? ESCAPE '\\'");
      params.push(`${q.action.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    }
    if (q.result) {
      parts.push('result = ?');
      params.push(q.result);
    }
    if (q.q) {
      const like = `%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      parts.push(
        "(target LIKE ? ESCAPE '\\' OR user LIKE ? ESCAPE '\\' OR ip LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\')",
      );
      params.push(like, like, like, like);
    }
    if (q.from) {
      parts.push('ts >= ?');
      params.push(q.from);
    }
    if (q.to) {
      parts.push('ts <= ?');
      params.push(q.to);
    }
    return { sql: parts.length ? `WHERE ${parts.join(' AND ')}` : '', params };
  }

  query(q: AuditQuery): AuditPage {
    const page = Number(q.page ?? 1);
    const pageSize = Number(q.pageSize ?? 50);
    const w = this.where(q);
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS n FROM audit ${w.sql}`).get(...w.params) as { n: number }
    ).n;
    const rows = this.db
      .prepare(`SELECT * FROM audit ${w.sql} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .all(...w.params, pageSize, (page - 1) * pageSize) as DbRow[];
    return { rows: rows.map(toApi), total, page, pageSize };
  }

  *csv(q: AuditQuery, limit = 100_000): Generator<string> {
    const w = this.where(q);
    yield 'id,ts,user,ip,action,target,result,detail,hash\n';
    const it = this.db
      .prepare(`SELECT * FROM audit ${w.sql} ORDER BY id ASC LIMIT ?`)
      .iterate(...w.params, limit) as Iterable<DbRow>;
    for (const r of it) {
      yield `${[r.id, r.ts, r.user, r.ip, r.action, r.target, r.result, r.detail, r.hash].map(csvCell).join(',')}\n`;
    }
  }
}

/** CSV cell with quoting and spreadsheet formula-injection guard. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) || s !== String(v) ? `"${s.replace(/"/g, '""')}"` : s;
}
