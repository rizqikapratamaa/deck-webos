# ADR-0103: Tools for the user's other app

## Status

Proposed (phase 3, not built)

## Date

2026-12-05

## Related

ADR-0003 (`exec(argv)`), ADR-0005 (sudo mode), ADR-0006 (upload pipeline), ADR-0100 (Docker over SSH)

## Context

The user runs another app on the same host that has a media library. They want a "rescan library" button that runs that app's CLI over SSH, and helpers to upload covers and ROMs into the right places.

## Proposed decision

1. **Rescan.** A single fixed argv, defined in server configuration (not editable from the browser), run through `exec(argv)`. The browser sends only "run rescan"; it never sends arguments. Output is streamed to the window and not stored. Audited.
2. **Upload helpers.** Thin UI flows on top of the existing upload endpoint (ADR-0006): the target directory comes from configuration, file types are limited by extension and magic bytes per helper (images for covers; an allowlist of ROM extensions), and the size cap is per helper. Writes outside `SAFE_WRITE_ROOTS` still need sudo mode.
3. No new host channel and no access to the other app's database or API.

## Alternatives

- **Call the other app's HTTP API.** Rejected: needs credentials for that app inside Deck and a new trust relationship.
- **Generic "run command" button.** Rejected: an unaudited second terminal.

## Security considerations

- If the CLI runs inside the other app's container (`docker exec`), the rescan is a Docker operation and inherits ADR-0100's risk; it should then need sudo mode.
- The configured argv is a fixed command; it must still be built with `shQuote`.
- Uploaded ROMs and covers are untrusted files; the existing `/raw` rules (attachment by default, sandbox CSP) still apply.

## Open questions

- Exact CLI and how it is invoked (host binary or `docker exec <container> ...`).
- Target directories for covers and ROMs, and their naming rules.
- Allowed ROM extensions and size caps.

## Before acceptance

- The CLI invocation and directories are known and recorded here.
- If `docker exec` is involved, ADR-0100 is Accepted first.
- Tests for argv construction and type checks per helper.

## Changelog

- 2026-12-05: Proposed.
