import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Db } from '../db/db.js';

/**
 * Server-side sessions (ADR-0005). The cookie holds a random 256-bit token; only its
 * SHA-256 is stored. Idle timeout + absolute lifetime; rotation (login, sudo) keeps
 * created_at so the absolute lifetime is never extended.
 */

export interface Session {
  id: string;
  tokenHash: string;
  user: string;
  createdAt: number;
  expiresAt: number;
  lastSeen: number;
  sudoUntil: number | null;
  sudoFailures: number;
  ip: string | null;
  userAgent: string | null;
}

export interface SessionOptions {
  idleMs: number;
  absoluteMs: number;
  sudoMs: number;
}

export type Lookup =
  | { status: 'ok'; session: Session }
  | { status: 'missing' }
  | { status: 'idle' | 'expired'; session: Session };

interface Row {
  token_hash: string;
  id: string;
  user: string;
  created_at: number;
  expires_at: number;
  last_seen: number;
  sudo_until: number | null;
  sudo_failures: number;
  ip: string | null;
  user_agent: string | null;
}

const fromRow = (r: Row): Session => ({
  id: r.id,
  tokenHash: r.token_hash,
  user: r.user,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  lastSeen: r.last_seen,
  sudoUntil: r.sudo_until,
  sudoFailures: r.sudo_failures,
  ip: r.ip,
  userAgent: r.user_agent,
});

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const TOUCH_EVERY_MS = 10_000;

export class SessionStore {
  constructor(
    private readonly db: Db,
    private readonly o: SessionOptions,
    private readonly now: () => number = Date.now,
  ) {}

  create(
    user: string,
    ip: string | null,
    userAgent: string | null,
  ): { token: string; session: Session } {
    const token = newToken();
    const t = this.now();
    const row: Row = {
      token_hash: hashToken(token),
      id: randomUUID(),
      user,
      created_at: t,
      expires_at: t + this.o.absoluteMs,
      last_seen: t,
      sudo_until: null,
      sudo_failures: 0,
      ip,
      user_agent: userAgent?.slice(0, 256) ?? null,
    };
    this.db
      .prepare(
        `INSERT INTO sessions (token_hash, id, user, created_at, expires_at, last_seen, sudo_until, sudo_failures, ip, user_agent)
         VALUES (@token_hash, @id, @user, @created_at, @expires_at, @last_seen, @sudo_until, @sudo_failures, @ip, @user_agent)`,
      )
      .run(row);
    return { token, session: fromRow(row) };
  }

  private status(s: Session): 'ok' | 'idle' | 'expired' {
    const t = this.now();
    if (t >= s.expiresAt) return 'expired';
    if (t - s.lastSeen >= this.o.idleMs) return 'idle';
    return 'ok';
  }

  lookup(token: string | undefined): Lookup {
    if (!token || token.length > 128) return { status: 'missing' };
    const r = this.db
      .prepare('SELECT * FROM sessions WHERE token_hash = ?')
      .get(hashToken(token)) as Row | undefined;
    if (!r) return { status: 'missing' };
    const session = fromRow(r);
    const st = this.status(session);
    return st === 'ok' ? { status: 'ok', session } : { status: st, session };
  }

  byId(id: string): Session | null {
    const r = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Row | undefined;
    if (!r) return null;
    const s = fromRow(r);
    return this.status(s) === 'ok' ? s : null;
  }

  /** Records activity (throttled writes). */
  touch(s: Session): void {
    const t = this.now();
    if (t - s.lastSeen < TOUCH_EVERY_MS) return;
    this.db.prepare('UPDATE sessions SET last_seen = ? WHERE id = ?').run(t, s.id);
    s.lastSeen = t;
  }

  /** New token for the same session (created_at and absolute expiry unchanged). */
  rotate(s: Session): string {
    const token = newToken();
    const h = hashToken(token);
    this.db
      .prepare('UPDATE sessions SET token_hash = ?, last_seen = ? WHERE id = ?')
      .run(h, this.now(), s.id);
    s.tokenHash = h;
    s.lastSeen = this.now();
    return token;
  }

  enterSudo(s: Session): string {
    const until = Math.min(this.now() + this.o.sudoMs, s.expiresAt);
    this.db
      .prepare('UPDATE sessions SET sudo_until = ?, sudo_failures = 0 WHERE id = ?')
      .run(until, s.id);
    s.sudoUntil = until;
    s.sudoFailures = 0;
    return this.rotate(s);
  }

  dropSudo(s: Session): void {
    this.db.prepare('UPDATE sessions SET sudo_until = NULL WHERE id = ?').run(s.id);
    s.sudoUntil = null;
  }

  isSudo(s: Session): boolean {
    return s.sudoUntil !== null && s.sudoUntil > this.now();
  }

  /** Counts a failed sudo attempt; returns the consecutive failure count. */
  sudoFailed(s: Session): number {
    this.db.prepare('UPDATE sessions SET sudo_failures = sudo_failures + 1 WHERE id = ?').run(s.id);
    s.sudoFailures++;
    return s.sudoFailures;
  }

  revoke(id: string): boolean {
    return this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id).changes > 0;
  }

  revokeAll(): number {
    return this.db.prepare('DELETE FROM sessions').run().changes;
  }

  list(): Session[] {
    return (this.db.prepare('SELECT * FROM sessions ORDER BY created_at').all() as Row[]).map(
      fromRow,
    );
  }

  /** Deletes idle/expired sessions and returns them (for audit + WebSocket closing). */
  expireStale(): { session: Session; reason: 'idle' | 'expired' }[] {
    const out: { session: Session; reason: 'idle' | 'expired' }[] = [];
    for (const s of this.list()) {
      const st = this.status(s);
      if (st !== 'ok') {
        this.revoke(s.id);
        out.push({ session: s, reason: st });
      }
    }
    return out;
  }
}
