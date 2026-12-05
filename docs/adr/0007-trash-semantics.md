# ADR-0007: Trash semantics

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0005 (which trash actions need sudo mode), ADR-0006 (path safety, `onConflict`, overwrite to trash), ADR-0010 (trash operations audited), ADR-0105 (low-disk notifications, proposed)

## Context

A single click in a browser should never destroy data on the server. Delete must be reversible until the user deliberately empties the trash, and that destructive step must need the password again.

## Decision

1. `TRASH_DIR` defaults to `~/.deck-trash`, relative to the SSH user's home.
2. Layout: the item goes to `<trash>/<yyyy-mm-dd>/<uuid>/<original-name>` and a sidecar to `<trash>/<yyyy-mm-dd>/<uuid>.json` with `{id, name, originalPath, deletedAt, size, type}`.
3. `DELETE /api/fs/entry` = SFTP `rename` into the trash. When source and trash are on different filesystems: copy, verify sizes, then remove the source. The source is not removed if verification fails.
4. `DELETE /api/fs/entry` on a path inside the trash is refused.
5. `GET /api/fs/trash` lists items from the sidecars. No sudo mode.
6. `POST /api/fs/trash/restore` moves an item back to `originalPath` using `onConflict` (`fail`, `overwrite`, `rename`; ADR-0006). No sudo mode when the target is inside `SAFE_WRITE_ROOTS`; sudo mode otherwise.
7. `POST /api/fs/trash/empty` and permanent delete of one trash item run `rm -rf -- <path>` via `exec(argv)` on paths verified to be inside `TRASH_DIR`. Both require sudo mode.
8. Overwrites during upload, save, copy, move and restore first move the replaced file to the trash (ADR-0006).
9. All trash operations are audited with original and trash paths.

## Alternatives

- **freedesktop.org Trash spec (`~/.local/share/Trash`).** Rejected: its `.trashinfo` format and per-mount trash directories add complexity, and mixing with the desktop trash of the host is not wanted.
- **Mark deleted in SQLite, keep the file in place.** Rejected: the file would still appear in every other tool on the host.
- **SFTP recursive delete for empty.** Rejected: one round trip per entry; `rm -rf --` on a verified path is one exec.
- **Sudo for listing and restore.** Rejected (ADR-0005): non-destructive.

## Consequences

- Deleting from another filesystem is a full copy and can be slow and fill the home filesystem.
- The trash is never emptied automatically; disk usage grows until the user empties it (low-disk warnings are ADR-0105, not built).
- If a sidecar is missing or corrupt, the item stays on disk but is not listed; it can still be reached in the Files app under `TRASH_DIR`.
- `rm -rf` runs only on paths checked by `resolvePath` to be inside `TRASH_DIR`; a bug there would be destructive, so it has dedicated tests.

## Where it lives

`apps/server/src/fs/trash.ts`, `apps/server/src/fs/routes.ts` (trash routes), `apps/web/src/apps/files/` (trash view).

## How to verify

- `apps/server/src/fs/trash.test.ts`: sidecar format, date bucket, path-inside-trash checks, refusal to delete inside trash.
- `apps/server/test/integration/trash.test.ts`: delete, list, restore with each `onConflict`, empty with and without sudo mode.
- `e2e/tests/trash.spec.ts`: delete then restore from the trash view.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: `GET /trash` and restore into safe roots do not require sudo mode (ADR-0005).
- 2026-12-05: deviation from brief: the sidecar is stored beside the item directory as `<uuid>.json` and also records `id`, `name` and `type`.
