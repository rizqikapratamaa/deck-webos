# ADR-0006: File API and path safety

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0003 (SFTP and exec), ADR-0005 (sudo gates, CSRF), ADR-0007 (trash), ADR-0010 (audited operations), ADR-0013 (headers), ADR-0018 (thumbnails, image types)

## Context

File names, contents and symlinks on the host are attacker-controlled data. Every path from the browser must stay inside `FS_ROOTS` even after symlinks are resolved, and file content served from Deck's origin must never execute there.

## Decision

**Path resolution.** One function, `resolvePath(input, mode)`, gates every path:

1. Reject NUL bytes, non-absolute paths and paths longer than 4096 characters.
2. `path.posix.normalize`, collapse a leading `//`, then strip trailing slashes.
3. Lexical pre-check: a normalized path outside every root gets 403 before any SFTP call, so the existence of files outside the roots cannot be probed.
4. `follow` mode: SFTP `realpath` of the path, then check the result is inside a root. `nofollow` mode: `realpath` of the parent plus the basename, then check. Roots are themselves `realpath`'d when the SSH connection becomes ready.
5. Outside every root after `realpath`: 403.
6. A root, the trash folder and any folder containing the trash cannot be renamed or deleted.
7. `list`, `raw`, `text` (read and save), `thumb`, `zip`, `chmod` and the upload target folder use `follow` (and so re-check the target). `stat`, `rename`, `delete` and the source of `copy` use `nofollow` and act on the link itself. `copy` reproduces symlinks as symlinks. `zip` skips symlinks entirely. `search` runs `find` without `-L`.
8. Writes outside `SAFE_WRITE_ROOTS` return 403 `{"sudoRequired": true}` unless sudo mode is active. `chmod` always needs sudo mode.
9. The Files app mirrors rule 8: each listing carries `writable` (inside `SAFE_WRITE_ROOTS`); a folder with `writable: false` is shown read-only with an "Enter sudo mode" button, and while sudo mode is active its write actions are enabled.

**Endpoints** (under `/api/fs`; all need a session; mutating ones need CSRF and are audited; downloads and zips are audited too):

- `GET /list`: name, type (file/dir/symlink/other), size, mtime, mode, uid/gid, symlink target, mime guess. Capped at 10 000 entries (`LIST_MAX_ENTRIES`), with `truncated` in the response when the cap was hit, plus `writable` for the folder.
- `GET /stat`, `POST /mkdir`, `POST /rename` (also move), `POST /copy` (server-side SFTP streams, recursive, capped at 50 000 entries and depth 64), `POST /touch`, `POST /chmod`.
- Conflicts: `onConflict` is `fail`, `overwrite` or `rename`. `overwrite` first moves the existing target to the trash, so replacing never destroys data. `rename` picks `name (n).ext`.
- `POST /upload?path&name&overwrite=1`: raw request body (`application/octet-stream`; any other type gets 415). Streamed into `.<name>.deck-part-<rand>` in the target directory and counted against `MAX_UPLOAD_BYTES` (20 GiB; a larger `Content-Length` gets 413 before any byte is written; a body shorter than `Content-Length` gets 400). Before close, `fsync@openssh.com` when the server supports it (ssh2 `SFTP.ext_openssh_fsync`). Then plain SFTP `rename` into place (OpenSSH refuses an existing target). Without `overwrite=1` an existing name gets 409; with it, the existing file is first moved to the trash, then renamed over; an existing folder of that name always gets 409. On abort or error the temp file is unlinked. Stale `.deck-part-*` older than 24 h are removed best effort when a directory is listed, at most 20 per listing.
- `GET /raw` (`download=1` forces `attachment` and is audited as `fs.download` unless it is a Range request): strong `ETag` `"<size hex>-<mtime hex>"`; a single `Range` gets 206, an unsatisfiable one 416, multiple ranges get a full 200; `If-None-Match` / `If-Modified-Since` give 304; `If-Range` honored; `Accept-Ranges: bytes`; `X-Content-Type-Options: nosniff`. `Content-Type` comes from an extension allowlist. Inline only for images, audio, video and plain text; images only when magic bytes agree with the extension. Everything else is `attachment` with `application/octet-stream`, including HTML, XML and JS/TS sources (`html htm xml js mjs cjs jsx ts tsx vue svelte`) that the editor still opens as text. Other text is served inline as `text/plain`. `Cache-Control: no-store`. Every `/raw` response carries `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'`. SVG is shown only via `<img>`, never inlined into the DOM.
- `GET /text` returns JSON `{content, etag, size, mtime}`; files above `MAX_EDIT_BYTES` (2 MiB) get 413, NUL bytes or invalid UTF-8 get 415. `PUT /text` takes JSON `{content}` and requires `If-Match` (428 without it); on mismatch 412 with the current ETag. It writes a temp file, applies the original mode (`chmod`) and, best effort, the original uid/gid (`chown`), then `posix-rename`. If the SFTP server lacks `posix-rename`, the original is first renamed to `.<name>.deck-old`, the temp file renamed into place, and the original restored if that fails, so a failed save never loses the file. Saves replace in place and do not go through the trash (ADR-0007). NUL bytes are refused (415); content above `MAX_EDIT_BYTES` gets 413.
- `GET /zip`: yazl `addReadStreamLazy`, one SFTP stream open at a time, capped by `ZIP_MAX_ENTRIES` (10 000), `ZIP_MAX_BYTES` (4 GiB) and depth 64, checked before the first byte is sent. Sent as `attachment` with the same sandbox CSP as `/raw`. Audited as `fs.zip`.
- `GET /search?path&q`: `timeout 10 find <dir> -xdev -maxdepth 8 -iname '*q*' -print0` through `exec(argv)`, with glob metacharacters in `q` escaped; at 500 results (`SEARCH_MAX_RESULTS`) or after 12 s the channel is closed. Only results inside the roots are returned, with `truncated` when a cap hit.
- `GET /thumb`: see ADR-0018. Trash endpoints: see ADR-0007.

## Alternatives

- **Check the normalized path without `realpath`.** Rejected: symlinks escape it.
- **Multipart upload.** Rejected: needs a multipart dependency; a raw body with `XMLHttpRequest` still reports progress.
- **Write in place.** Rejected: an aborted upload or save would leave a truncated file.
- **CSP sandbox only on SVG.** Rejected: any type mistake (HTML sniffed as text, a polyglot) would then run script on Deck's origin. A sandbox header on every `/raw` response costs nothing.
- **Multi-range (multipart/byteranges) responses.** Rejected: browsers' media players use single ranges; the added code is not worth it.
- **`archiver` for zips.** Rejected: yazl is smaller and its lazy streams fit the one-stream-at-a-time limit.

## Consequences

- Each request pays one or two SFTP `realpath` round trips.
- A TOCTOU window remains between `realpath` and the operation: a process on the host could swap a path component for a symlink in between. Deck cannot close this over SFTP; the impact is bounded by the SSH user's own permissions.
- `chown` on save may fail (not root); the file then keeps the SSH user's ownership, which is reported, not hidden.
- Overwrite fills the trash; it is never emptied automatically (ADR-0007).

## Where it lives

`apps/server/src/fs/paths.ts` (`resolvePath`), `fs/service.ts` (operations), `fs/routes.ts`, `fs/mime.ts` (allowlist, magic bytes), `fs/range.ts` (ETag, Range, conditionals), `fs/service.ts` (`upload`, `writeAtomic`, `zipPlan`, `search`), `fs/routes.ts` (yazl zip stream), `packages/shared/src/paths.ts`, `packages/shared/src/api.ts` (zod schemas), `packages/shared/src/constants.ts` (`LIST_MAX_ENTRIES`, `SEARCH_MAX_RESULTS`, `UPLOAD_PART_MARKER`), `apps/web/src/apps/{files,editor}/`, `apps/web/src/api/upload.ts`.

## How to verify

- `apps/server/src/fs/paths.test.ts`: traversal, symlink escape, unicode, trailing slashes, `//`, `..` at every position, NUL, length, no filesystem access for outside paths.
- `apps/server/src/fs/range.test.ts`: ETag, Range parsing, 304 and `If-Range` logic, magic bytes, content types and disposition (mime is tested here; there is no `mime.test.ts`).
- `apps/server/src/fs/service.test.ts`: the save fallback without `posix-rename` replaces the file, and keeps the original when the final rename fails.
- `apps/server/test/integration/fs.test.ts`: list/stat, root protection, sudo for writes outside `SAFE_WRITE_ROOTS`, upload incl. `MAX_UPLOAD_BYTES` and abort with no partial file left, Range download, sandboxed fake image and SVG, zip, text conflict with mode kept, binary and oversized text, search, audit entries, symlink escape denial.
- `e2e/tests/files.spec.ts`, `e2e/tests/editor.spec.ts`.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: uploads use a raw `application/octet-stream` body, not multipart.
- 2026-12-05: deviation from brief: the `sandbox` CSP is sent on every `/raw` response, not only for SVG.
- 2026-12-05: deviation from brief: `overwrite` moves the existing target to the trash before replacing it.
- 2026-12-05: deviation from brief: multi-range requests get a full 200 response.
- 2026-12-05: deviation from brief: `list`, `raw`, `text`, `thumb` and `zip` follow symlinks by default (re-checking roots); `stat`, `rename`, `delete` and `copy` act on the link.
- 2026-12-05: deviation from brief: zip caps are the new settings `ZIP_MAX_ENTRIES` and `ZIP_MAX_BYTES`.
- 2026-12-05: deviation from brief: the Files app shows folders outside `SAFE_WRITE_ROOTS` as read-only and enables writes there only while sudo mode is active, matching the server rule that such writes need sudo mode.
- 2026-12-05: upload overwrite is documented as trash-then-`rename` (not `posix-rename`); response codes 415/400/416/428, the lexical pre-check, copy caps and follow-mode list corrected; "Where it lives" drops the non-existent `fs/upload.ts` and `fs/zip.ts`; "How to verify" drops the non-existent `fs/mime.test.ts`.
- 2026-12-05: `/raw` serves HTML, XML and JS/TS sources as `attachment` (was `text/plain` inline, contrary to this ADR and the brief) and sends `Cache-Control: no-store` (was `private, no-cache`). The save fallback without `posix-rename` keeps the original until the new file is in place (it used to unlink it first).
