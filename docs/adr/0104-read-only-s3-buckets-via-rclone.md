# ADR-0104: Read-only S3-compatible buckets via rclone

## Status

Proposed (phase 3, not built)

## Date

2026-12-05

## Related

ADR-0003 (`exec(argv)`), ADR-0006 (download headers), ADR-0019 (no third-party origins in the browser)

## Context

The user wants to browse S3-compatible buckets (list, preview, download) from Deck. The browser must not talk to the storage provider directly (ADR-0019), and Deck should not hold cloud credentials.

## Proposed decision

1. Use `rclone` on the host, run through `exec(argv)` over SSH. Credentials live only in the host user's rclone config; Deck never reads or stores them.
2. Operations: `rclone lsjson <remote>:<path>` for listing, `rclone cat <remote>:<path>` (with `--offset`/`--count` for Range) for download and preview. Nothing else.
3. Remote names come from a configured allowlist; paths are validated (no NUL, length cap) and passed as argv.
4. Responses reuse `/raw` header rules: attachment by default, sandbox CSP, `nosniff`.
5. Read-only is enforced in two places: Deck only issues `lsjson` and `cat`, and the bucket credentials on the host should be read-only at the provider.

## Alternatives

- **AWS SDK in Deck.** Rejected: Deck would hold cloud credentials and gain a large dependency.
- **Pre-signed URLs to the browser.** Rejected: third-party origin in the browser, breaks CSP and the no-off-origin rule.
- **`rclone mount` on the host and browse via SFTP.** Rejected: a FUSE mount on the host is a bigger change with its own failure modes.

## Security considerations

- Deck-side read-only is only as strong as the argv allowlist; provider-side read-only keys are required for a real guarantee.
- Object names are untrusted; render as text.
- Large downloads stream through SSH and Deck; bandwidth and channel use (ADR-0003 `MaxSessions`).
- Credentials in `~/.config/rclone/rclone.conf` are readable by anyone with the SSH key; that is already true for every file of the user.

## Open questions

- Is `rclone` installed on the host, and which version (for `lsjson` fields)?
- Which remotes are in scope?
- Should thumbnails be generated for bucket images?

## Before acceptance

- Remote allowlist format decided.
- Provider-side read-only credentials confirmed by the user.
- Fake host gains an rclone stub (local backend) for integration tests.

## Changelog

- 2026-12-05: Proposed.
