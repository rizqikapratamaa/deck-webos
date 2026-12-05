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
2. `path.posix.normalize`, then strip a trailing slash.
3. `follow` mode: SFTP `realpath` of the path, then check the result is inside a root. `nofollow` mode: `realpath` of the parent plus the basename, then check. Roots are themselves `realpath`'d when the SSH connection becomes ready.
4. Outside every root: 403.
5. A root itself cannot be renamed or deleted.
6. `list`, `raw`, `text`, `thumb` and `zip` use `follow` (and so re-check the target). `stat`, `rename`, `delete` and the source of `copy` use `nofollow` and act on the link itself. `copy` reproduces symlinks as symlinks. `zip` skips symlinks entirely. `search` runs `find` without `-L`.
7. Writes outside `SAFE_WRITE_ROOTS` return 403 `{"sudoRequired": true}` unless sudo mode is active. `chmod` always needs sudo mode.

**Endpoints** (under `/api/fs`; all need a session; mutating ones need CSRF and are audited; downloads and zips are audited too):

- `GET /list`: name, type (file/dir/symlink/other), size, mtime, mode, uid/gid, symlink target, mime guess. Capped at 10 000 entries (`LIST_MAX_ENTRIES`), with a flag in the response when the cap was hit.
- `GET /stat`, `POST /mkdir`, `POST /rename` (also move), `POST /copy` (server-side SFTP streams, recursive with depth and count caps), `POST /touch`, `POST /chmod`.
- Conflicts: `onConflict` is `fail`, `overwrite` or `rename`. `overwrite` first moves the existing target to the trash, so replacing never destroys data. `rename` picks `name (n).ext`.
- `POST /upload?path&name&overwrite`: raw request body (`application/octet-stream`). Streamed into `.<name>.deck-part-<rand>` in the target directory and counted against `MAX_UPLOAD_BYTES` (20 GiB; a larger `Content-Length` gets 413 before any byte is written). Before close, `fsync@openssh.com` when the server supports it (ssh2 `SFTP.ext_openssh_fsync`). Then: no overwrite = plain SFTP `rename` (OpenSSH refuses an existing target); overwrite = `posix-rename@openssh.com` (ssh2 `SFTP.ext_openssh_rename`). On abort or error the temp file is unlinked. Stale `.deck-part-*` older than 24 h are removed best effort when a directory is listed, at most 20 per listing.
- `GET /raw`: strong `ETag` `"size-mtime"`; a single `Range` gets 206, multiple ranges get a full 200; `If-None-Match` / `If-Modified-Since` give 304; `If-Range` honored; `Accept-Ranges: bytes`; `X-Content-Type-Options: nosniff`. `Content-Type` comes from an extension allowlist. Inline only for images, audio, video and plain text; images only when magic bytes agree with the extension. Everything else, including HTML and JS, is `attachment` with `application/octet-stream`. Text is served as `text/plain`. Every `/raw` response carries `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'`. SVG is shown only via `<img>`, never inlined into the DOM.
- `GET /text` returns JSON `{content, etag}`. `PUT /text` requires `If-Match`; on mismatch 412 with the current ETag. It writes a temp file, applies the original mode (`chmod`) and, best effort, the original uid/gid (`chown`), then `posix-rename`. NUL bytes are refused; content above `MAX_EDIT_BYTES` (2 MiB) gets 413.
- `GET /zip`: yazl `addReadStreamLazy`, one SFTP stream open at a time, capped by `ZIP_MAX_ENTRIES` (10 000) and `ZIP_MAX_BYTES` (4 GiB). Audited as `fs.zip`.
- `GET /search?path&q`: `timeout 10 find <dir> -xdev -maxdepth 8 -iname '*q*' -print0` through `exec(argv)`, with glob metacharacters in `q` escaped; at 500 results the channel is closed.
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

`apps/server/src/fs/paths.ts` (`resolvePath`), `fs/service.ts` (operations), `fs/routes.ts`, `fs/mime.ts` (allowlist, magic bytes), `fs/range.ts` (ETag, Range, conditionals), `fs/upload.ts`, `fs/zip.ts`, `packages/shared/src/paths.ts`, `packages/shared/src/api.ts` (zod schemas), `apps/web/src/apps/{files,editor}/`, `apps/web/src/api/upload.ts`.

## How to verify

- `apps/server/src/fs/paths.test.ts`: traversal, symlink escape, unicode, trailing slashes, `//`, `..` at every position, NUL, length, root protection.
- `apps/server/src/fs/range.test.ts`, `fs/mime.test.ts`: ETag, 206/200/304/412 logic, magic bytes, disposition.
- `apps/server/test/integration/fs.test.ts`: list/stat, upload incl. abort with no partial file left, Range download, zip, text conflict, symlink escape denial.
- `e2e/tests/files.spec.ts`, `e2e/tests/editor.spec.ts`.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: uploads use a raw `application/octet-stream` body, not multipart.
- 2026-12-05: deviation from brief: the `sandbox` CSP is sent on every `/raw` response, not only for SVG.
- 2026-12-05: deviation from brief: `overwrite` moves the existing target to the trash before replacing it.
- 2026-12-05: deviation from brief: multi-range requests get a full 200 response.
- 2026-12-05: deviation from brief: `list`, `raw`, `text`, `thumb` and `zip` follow symlinks by default (re-checking roots); `stat`, `rename`, `delete` and `copy` act on the link.
- 2026-12-05: deviation from brief: zip caps are the new settings `ZIP_MAX_ENTRIES` and `ZIP_MAX_BYTES`.
