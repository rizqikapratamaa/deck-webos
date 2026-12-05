import type { Db } from '../db/db.js';

export interface UserRow {
  username: string;
  pw_hash: string;
  created_at: number;
  updated_at: number;
}

export function getUser(db: Db, username: string): UserRow | null {
  return (
    (db.prepare('SELECT * FROM users WHERE username = ?').get(username) as UserRow | undefined) ??
    null
  );
}

/** Phase 1 is single-user (ADR-0001): the first (only) user. */
export function soleUser(db: Db): UserRow | null {
  return (
    (db.prepare('SELECT * FROM users ORDER BY created_at LIMIT 1').get() as UserRow | undefined) ??
    null
  );
}

export function upsertUser(
  db: Db,
  username: string,
  pwHash: string,
  now = Date.now(),
): 'created' | 'updated' {
  const existing = getUser(db, username);
  if (existing) {
    db.prepare('UPDATE users SET pw_hash = ?, updated_at = ? WHERE username = ?').run(
      pwHash,
      now,
      username,
    );
    return 'updated';
  }
  const others = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (others.n > 0)
    throw new Error('Deck is single-user: another user already exists (see ADR-0001)');
  db.prepare(
    'INSERT INTO users (username, pw_hash, created_at, updated_at) VALUES (?, ?, ?, ?)',
  ).run(username, pwHash, now, now);
  return 'created';
}
