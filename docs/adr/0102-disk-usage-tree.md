# ADR-0102: Disk-usage tree (ncdu-style)

## Status

Proposed (phase 3, not built)

## Date

2026-12-05

## Related

ADR-0003 (`exec(argv)`), ADR-0006 (`resolvePath`, `FS_ROOTS`), ADR-0007 (delete goes to trash), ADR-0105 (low-disk notifications)

## Context

When a disk fills up, the user needs to see which directories are large, like `ncdu`, and delete from there.

## Proposed decision

1. Scan with `timeout <s> du -x -k --max-depth=<d> -0 <dir>` (or `-a` for files) through `exec(argv)`; `<dir>` passes `resolvePath` and must be inside `FS_ROOTS`.
2. Bounded: time cap, depth cap, result cap; the channel is closed at the cap and the UI says the result is partial.
3. Results are shown as a sortable tree; deeper levels are loaded on demand with a new bounded scan.
4. Deleting from the tree uses the normal trash path (ADR-0007), never `rm` directly.
5. Scans are not stored on the server.

## Alternatives

- **`ncdu -o-` export.** Rejected as the default: `ncdu` is not guaranteed on the host; could be an optional fast path.
- **Recursive SFTP `stat`.** Rejected: one round trip per entry.

## Security considerations

- A scan of a large tree loads the host's disk; caps and `timeout` bound it, and only one scan runs at a time.
- File names in the output are untrusted; `-0` separators avoid newline confusion; render as text.
- `du` does not follow symlinks by default; keep it that way.

## Open questions

- Default caps (time, depth, entries)?
- Should one scan run per mount (`-x`) or across mounts?

## Before acceptance

- Parser for NUL-separated `du` output with fixtures (unicode, newlines in names).
- Integration test on the fake host with the cap reached.

## Changelog

- 2026-12-05: Proposed.
