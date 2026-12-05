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
3. `DELETE /api/fs/entry` = SFTP `rename` into the trash (the trash day and item folders are created with mode 0700). When source and trash are on different filesystems (SFTP failure on rename): copy, verify entry count and byte total, then remove the source. The source is not removed if verification fails.
4. `DELETE /api/fs/entry` on a path inside the trash is refused (400); on a folder that contains the trash, 403.
5. `GET /api/fs/trash` returns `{trashDir, items}` from the sidecars, newest first, at most 5 000 items. Corrupt sidecars are skipped. No sudo mode.
6. `POST /api/fs/trash/restore` moves an item back to `originalPath` using `onConflict` (`fail`, `overwrite`, `rename`; ADR-0006), recreating missing parent folders. No sudo mode when the target is inside `SAFE_WRITE_ROOTS`; sudo mode otherwise.
7. `POST /api/fs/trash/empty` (every `yyyy-mm-dd` folder) and `POST /api/fs/trash/delete` (one item, by id) run `rm -rf -- <path>` via `exec(argv)` on paths built from `TRASH_DIR` and a server-generated UUID that the request schema validates. Both require sudo mode.
8. Overwrites during upload, copy, move and restore first move the replaced file to the trash (ADR-0006). Text editor saves do not: they replace the file atomically after an `If-Match` check, so the trash is not filled with one copy per save.
9. All trash operations are audited: `fs.trash` (original path, item id), `trash.restore` (restored path, id), `trash.delete` (original path, id), `trash.empty` (item count).

## Alternatives

- **freedesktop.org Trash spec (`~/.local/share/Trash`).** Rejected: its `.trashinfo` format and per-mount trash directories add complexity, and mixing with the desktop trash of the host is not wanted.
- **Mark deleted in SQLite, keep the file in place.** Rejected: the file would still appear in every other tool on the host.
- **SFTP recursive delete for empty.** Rejected: one round trip per entry; `rm -rf --` on a verified path is one exec.
- **Sudo for listing and restore.** Rejected (ADR-0005): non-destructive.

## Consequences

- Deleting from another filesystem is a full copy and can be slow and fill the home filesystem.
- The trash is never emptied automatically; disk usage grows until the user empties it (low-disk warnings are ADR-0105, not built).
- If a sidecar is missing or corrupt, the item stays on disk but is not listed; it can still be reached in the Files app under `TRASH_DIR`.
- `rm -rf` runs only through `FileService.removeTree`, which refuses `/`, every root, `TRASH_DIR` itself, paths with fewer than two components, and anything outside both the roots and `TRASH_DIR`. Besides emptying and permanent delete it removes the source of a verified cross-filesystem move and the partial target of a failed copy. A bug there would be destructive; the integration tests cover the trash paths.

## Where it lives

`apps/server/src/fs/trash.ts`, `apps/server/src/fs/service.ts` (`moveResolved`, `removeTree`, conflict policy), `apps/server/src/fs/routes.ts` (trash routes), `packages/shared/src/constants.ts` (`TRASH_SIDECAR_SUFFIX`), `apps/web/src/apps/files/TrashView.tsx`.

## How to verify

- `apps/server/test/integration/trash.test.ts`: delete with sidecar and restore, restore next to an existing file with `onConflict=rename`, folders deleted recursively, a symlink trashed as the link, refusal to trash something already in the trash, permanent delete and empty need sudo mode. There is no unit `trash.test.ts`.
- `e2e/tests/trash.spec.ts`: move to trash, restore, and delete forever with sudo mode.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: `GET /trash` and restore into safe roots do not require sudo mode (ADR-0005).
- 2026-12-05: deviation from brief: the sidecar is stored beside the item directory as `<uuid>.json` and also records `id`, `name` and `type`.
- 2026-12-05: permanent delete endpoint (`POST /api/fs/trash/delete`), list cap, audit actions and the real `removeTree` guard documented; "How to verify" names the tests that exist (no unit `trash.test.ts`).
- 2026-12-05: item 8 corrected: editor saves replace in place (atomic rename, `If-Match`) and do not trash the previous version. The brief asks only for temp file plus rename on save.
