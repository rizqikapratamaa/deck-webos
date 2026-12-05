/**
 * Ordered schema migrations tracked with PRAGMA user_version (ADR-0011).
 * NEVER edit an applied migration: append a new one.
 */
export const migrations: readonly string[] = [
  // 1: initial schema
  `
  CREATE TABLE users (
    username    TEXT PRIMARY KEY,
    pw_hash     TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );

  CREATE TABLE sessions (
    token_hash  TEXT PRIMARY KEY,
    id          TEXT NOT NULL UNIQUE,
    user        TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
    created_at  INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL,
    last_seen   INTEGER NOT NULL,
    sudo_until  INTEGER,
    sudo_failures INTEGER NOT NULL DEFAULT 0,
    ip          TEXT,
    user_agent  TEXT
  );
  CREATE INDEX sessions_user ON sessions(user);

  CREATE TABLE audit (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    ts         TEXT NOT NULL,
    user       TEXT,
    ip         TEXT,
    ua         TEXT,
    action     TEXT NOT NULL,
    target     TEXT,
    detail     TEXT,
    result     TEXT NOT NULL CHECK (result IN ('ok','fail','deny')),
    prev_hash  TEXT NOT NULL,
    hash       TEXT NOT NULL
  );
  CREATE INDEX audit_ts ON audit(ts);
  CREATE INDEX audit_action ON audit(action);
  CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit
    BEGIN SELECT RAISE(ABORT, 'audit rows are append-only'); END;

  CREATE TABLE audit_checkpoints (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    ts               TEXT NOT NULL,
    pruned_through   INTEGER NOT NULL,
    last_hash        TEXT NOT NULL
  );

  CREATE TABLE settings (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  );

  CREATE TABLE terminals (
    id              TEXT PRIMARY KEY,
    created_at      INTEGER NOT NULL,
    last_detach_at  INTEGER
  );
  `,
];
