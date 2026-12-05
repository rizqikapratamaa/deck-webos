# ADR-0010: Audit log hash chain

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0002 (audit integrity is an asset), ADR-0004 and ADR-0005 (auth events), ADR-0006, ADR-0007, ADR-0008 (operations logged), ADR-0011 (storage)

## Context

The user must be able to see what happened through Deck and detect if the record was altered. The log must never become a store of secrets, file contents or terminal data.

## Decision

1. Table `audit` (id, ts, user, ip, ua, action, target, detail JSON, result, prev_hash, hash) is append-only. A SQLite trigger rejects every `UPDATE`.
2. `hash = sha256(prev_hash || canonical_json(row))`, hex encoded. `canonical_json` serializes `{id, ts, user, ip, ua, action, target, detail, result}` with keys sorted. The genesis `prev_hash` is 64 zeros.
3. Events logged: login success and failure, logout, sudo enter and drop, session expiry (`session.expire`), every mutating file operation with paths, downloads and zip exports (`fs.zip`), trash operations, `terminal.open/attach/detach/kill`, SSH connect, disconnect and host-key mismatch, config check failures, CLI actions.
4. Redaction: any `detail` key matching `/pass|secret|token|cookie|key|authorization/i` is replaced before hashing. File contents and terminal data are never passed to the audit function.
5. Retention: a daily job deletes rows older than `AUDIT_RETENTION_DAYS` (180) and writes a row to `audit_checkpoints` with the last pruned id and its hash, so verification starts from the checkpoint instead of genesis.
6. Verification walks the chain from the latest checkpoint (or genesis) and reports the first broken id. Available as CLI `audit:verify` and as a button in the Audit app.
7. The Audit app: filterable, paginated table and CSV export. CSV cells starting with `=`, `+`, `-`, `@`, tab or carriage return are prefixed so spreadsheets do not run them as formulas.

## Alternatives

- **Plain log file.** Rejected: no tamper evidence, harder to filter.
- **HMAC chain with a key.** Rejected for phase 1: the key would live in the same container as the database, so it adds little against an attacker who has the container.
- **Ship logs off the box.** Rejected for phase 1: needs a remote sink (a third-party origin or a new service).
- **Forbid `DELETE` by trigger too.** Rejected: retention must delete; checkpoints keep the chain verifiable instead.

## Consequences

- Editing, inserting or deleting a single row in the middle is detected.
- An attacker with write access to the database file can rewrite the whole chain consistently from any point. There is no external anchor; residual risk recorded in `docs/SECURITY.md`.
- Deleting the newest rows (truncating the tail) is not detectable from the chain alone.
- Redaction by key name is a safety net, not a guarantee; callers must not put secrets in `detail`.

## Where it lives

`apps/server/src/audit/audit.ts` (append, canonical JSON, verify, retention, CSV), `apps/server/src/db/migrations.ts` (tables, trigger), `apps/server/src/cli.ts` (`audit:verify`), `apps/web/src/apps/audit/`.

## How to verify

- `apps/server/src/audit/audit.test.ts`: chain build, tamper detection (changed field, deleted middle row, inserted row), `UPDATE` rejected by trigger, redaction, retention with checkpoint still verifying, CSV formula guard.
- `apps/server/test/integration/audit.test.ts`: real operations produce the expected entries and the chain verifies.
- `e2e/tests/audit.spec.ts`: entries visible, verify button reports OK.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: checkpoints are stored in a separate table `audit_checkpoints`.
