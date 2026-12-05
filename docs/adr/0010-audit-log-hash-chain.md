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

1. Table `audit` (id, ts, user, ip, ua, action, target, detail JSON, result, prev_hash, hash) is append-only. A SQLite trigger rejects every `UPDATE`. Each row's `id` is set explicitly to the `AUTOINCREMENT` high-water mark (`sqlite_sequence`) plus one, inside the append transaction.
2. `hash = sha256(prev_hash || canonical_json(row))`, hex encoded. `canonical_json` serializes `{id, ts, user, ip, ua, action, target, detail, result}` with keys sorted at every depth and `undefined` values dropped. The genesis `prev_hash` is 64 zeros.
3. Events logged: login success and failure (`auth.login`), logout (`auth.logout`), sudo enter and drop (`sudo.enter`, `sudo.drop`), session expiry (`session.expire`) and revocation after failed sudo attempts (`session.revoke`), every mutating file operation with paths (`fs.mkdir`, `fs.touch`, `fs.move`, `fs.copy`, `fs.chmod`, `fs.trash`, `fs.upload`, `fs.write`), downloads (`fs.download`) and zip exports (`fs.zip`), trash operations (`trash.restore`, `trash.delete`, `trash.empty`), `terminal.open/attach/detach/kill`, SSH connect, disconnect and host-key mismatch (`ssh.*`), config check failures (`config.invalid`), CLI actions (`cli.*`), settings changes (`settings.update`), and the log's own `audit.export`, `audit.verify` and `audit.prune`.
4. Redaction: any `detail` key matching `/pass|secret|token|cookie|authorization|private|ticket|key/i` is replaced before hashing. File contents and terminal data are never passed to the audit function.
5. Retention: a job at startup and then daily deletes rows older than `AUDIT_RETENTION_DAYS` (180), writes a row to `audit_checkpoints` with the last pruned id and its hash, so verification starts from the checkpoint instead of genesis, and appends an `audit.prune` event.
6. Verification walks the chain from the latest checkpoint (or genesis) and reports the first broken id; it also reports rows missing at the end when `sqlite_sequence` is ahead of the last row. The result is `{ok, checked, firstBadId, reason, prunedThrough}`. Available as CLI `audit:verify` and as a button in the Audit app (`POST /api/audit/verify`, itself audited).
7. The Audit app: filterable (action prefix, result, free text, time range), paginated table (`GET /api/audit`, 50 rows per page by default; each row includes its `hash`) and CSV export (`GET /api/audit/export.csv`, at most 100 000 rows, audited as `audit.export`). CSV cells starting with `=`, `+`, `-`, `@`, tab or carriage return are prefixed with `'` so spreadsheets do not run them as formulas.

## Alternatives

- **Plain log file.** Rejected: no tamper evidence, harder to filter.
- **HMAC chain with a key.** Rejected for phase 1: the key would live in the same container as the database, so it adds little against an attacker who has the container.
- **Ship logs off the box.** Rejected for phase 1: needs a remote sink (a third-party origin or a new service).
- **Forbid `DELETE` by trigger too.** Rejected: retention must delete; checkpoints keep the chain verifiable instead.

## Consequences

- Editing, inserting or deleting a single row in the middle is detected.
- An attacker with write access to the database file can rewrite the whole chain consistently from any point. There is no external anchor; residual risk recorded in `docs/SECURITY.md`.
- Deleting the newest rows (truncating the tail) is detected through `sqlite_sequence`, unless the attacker also lowers `sqlite_sequence`.
- Redaction by key name is a safety net, not a guarantee; callers must not put secrets in `detail`.

## Where it lives

`apps/server/src/audit/audit.ts` (append, canonical JSON, redaction, verify, retention, CSV), `apps/server/src/audit/routes.ts` (list, export, verify), `apps/server/src/services.ts` (retention job, SSH events), `apps/server/src/db/migrations.ts` (tables, trigger), `apps/server/src/cli.ts` (`audit:verify`), `packages/shared/src/api.ts` (`AuditRow`, `AuditVerifyResult`), `apps/web/src/apps/audit/`.

## How to verify

- `apps/server/src/audit/audit.test.ts`: canonical JSON, redaction, chain from genesis, `UPDATE` rejected by trigger, tamper detection (changed row with the trigger dropped, deleted middle row, deleted tail rows, deleted first rows without a checkpoint), retention with checkpoint still verifying, filters and pagination, CSV formula guard.
- `apps/server/test/integration/audit.test.ts`: SSH connect and login are recorded, the chain verifies, CSV export works and tampering is detected.
- `e2e/tests/audit.spec.ts`: entries visible, verify button reports OK, filters.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: checkpoints are stored in a separate table `audit_checkpoints`.
- 2026-12-05: deviation from brief: audit API rows include `hash`, and the verify result includes `prunedThrough` (the checkpoint verification started from).
- 2026-12-05: tail truncation is detected via `sqlite_sequence` (Consequences corrected); action names, endpoints, export cap and startup retention run documented; "How to verify" matches the tests that exist.
- 2026-12-05: the redaction pattern matches `key` anywhere in a key (it matched only a trailing `key`, so `keyFile` slipped through) and also `private` and `ticket`. The CLI read commands `user:show` and `sessions:list` are now audited too.
