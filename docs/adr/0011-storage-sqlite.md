# ADR-0011: Storage (SQLite)

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0005 (`sessions`), ADR-0008 (`terminals`), ADR-0010 (`audit`, `audit_checkpoints`), ADR-0016 (`/data` volume), ADR-0018 (thumbnail cache on disk, not in SQLite)

## Context

Deck needs a small amount of durable state: one user, sessions, the audit log, server-side settings and terminal bookkeeping. It runs as one Node process in a read-only container with one writable volume at `/data`.

## Decision

1. SQLite through better-sqlite3 (synchronous API), database file `DATA_DIR/deck.db` (`/data/deck.db`); `DATA_DIR` is created with mode 0700 if missing.
2. On open: `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL`.
3. Migrations are an ordered array in code. `PRAGMA user_version` records how many are applied. An applied migration is never edited; changes are new migrations. Each migration runs in a transaction; a database newer than the build is refused.
4. Tables:
   - `users`: one row in phase 1 (username, pw_hash (argon2id), created_at, updated_at).
   - `sessions`: token_hash (PK, sha256), id (uuid, unique), user (references `users`, `ON DELETE CASCADE`), created_at, expires_at, last_seen, sudo_until, sudo_failures, ip, user_agent.
   - `audit` and `audit_checkpoints` (ADR-0010).
   - `settings`: key/value for server-side preferences.
   - `terminals`: terminal id and detach time for the janitor (ADR-0008).
5. No `thumb_index` table: the thumbnail cache uses file mtimes on disk for LRU (ADR-0018).
6. Only Deck's process opens the database. The CLI runs inside the same container against the same file.

## Alternatives

- **PostgreSQL.** Rejected: a second container and credentials for a few hundred rows a day.
- **JSON files.** Rejected: no transactions, no constraints, no triggers for the audit log.
- **node:sqlite (built into Node 22).** Rejected: still marked experimental in Node 22; better-sqlite3 is named in the brief.
- **A migration library.** Rejected: an array plus `user_version` is a few lines and has no dependency.

## Consequences

- WAL creates `-wal` and `-shm` files beside the database in `/data`; backups must copy all three while stopped, or use SQLite's backup API. Deck ships no backup feature.
- better-sqlite3 is a native module and needs its install script (ADR-0017 exception).
- Synchronous queries block the event loop; acceptable at single-user load and kept to indexed lookups.

## Where it lives

`apps/server/src/db/db.ts` (open, pragmas, `migrate`), `apps/server/src/db/migrations.ts`, `apps/server/src/settings/routes.ts` (`PUT /api/settings`: theme, wallpaper, font size), `DATA_DIR` volume in `deploy/docker-compose.yml`.

## How to verify

- `apps/server/src/db/db.test.ts`: a fresh database reaches the latest `user_version`, `foreign_keys` is on and every table exists. Re-running migrations is not tested separately.
- `apps/server/src/audit/audit.test.ts`: `UPDATE` on `audit` is rejected.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: added tables `audit_checkpoints` and `terminals`; no `thumb_index` table.
- 2026-12-05: file name, pragmas and column lists match `db.ts` and `migrations.ts` (`updated_at`, `sudo_failures`); the test is `db/db.test.ts`, not `migrations.test.ts`.
