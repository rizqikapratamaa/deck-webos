# ADR-0105: Low-disk notifications

## Status

Proposed (phase 3, not built)

## Date

2026-12-05

## Related

ADR-0007 (trash grows until emptied), ADR-0009 (monitor polls only while open, `df` parser), ADR-0019 (no third-party origins)

## Context

The trash is never emptied automatically and uploads can be up to 20 GiB. The user wants a warning before a disk fills up.

## Proposed decision

1. A background check every few minutes runs `df -PkT` through `exec(argv)` and reuses the monitor's `df` parser (ADR-0009).
2. Thresholds per mount (for example used percentage and free bytes) from configuration.
3. Notification inside Deck only: a menu-bar indicator and a toast for open sessions, fed by an authenticated endpoint the UI already polls.
4. Crossing a threshold is audited once per crossing, not on every check.

## Alternatives

- **Email, push or chat webhooks.** Rejected for this ADR: sending messages to third parties needs new secrets and a new outbound channel; would need its own ADR.
- **Only show in the monitor window.** Rejected: the point is to warn when the monitor is closed.

## Security considerations

- This changes ADR-0009's rule "poll only while a subscriber exists" for `df`; the extra exec is cheap and constant but runs even with no one signed in.
- The trash size should be shown next to the warning so the user knows what emptying would free.

## Open questions

- Interval and default thresholds?
- Should the check run when no session exists at all?
- Any notification outside the open UI?

## Before acceptance

- ADR-0009 amended (Changelog) for the background `df` check.
- Threshold config added to `config.ts` with validation and tests.

## Changelog

- 2026-12-05: Proposed.
