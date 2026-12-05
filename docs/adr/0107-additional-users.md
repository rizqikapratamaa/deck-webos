# ADR-0107: Additional users

## Status

Proposed (phase 3, not built)

## Date

2026-12-05

## Related

ADR-0001 (phase 1 is single-user by design), ADR-0003 (one SSH user), ADR-0004 (`ALLOWED_USERS`, Deck password), ADR-0005 (sessions), ADR-0010 (audit records the user), ADR-0011 (`users` table)

## Context

Phase 1 has exactly one user. All host access runs as one SSH account (`qika`, in `docker`). A second Deck user would, as built, get the same host powers as the first.

## Proposed decision

1. Each Deck user maps to **their own** host account and SSH key; Deck opens one SSH connection per active user. A second Deck user never acts as `qika`.
2. Per-user settings: `FS_ROOTS`, `SAFE_WRITE_ROOTS`, terminal allowed or not, `TRASH_DIR`.
3. `ALLOWED_USERS` and the `users` table must agree; the Authelia `Remote-User` must equal the Deck username.
4. Sessions, terminals (`deck-<id>` on each user's own tmux socket), audit entries and settings are scoped per user; the audit chain stays global.
5. Admin-only actions (user management, audit of all users) need sudo mode by an admin.

## Alternatives

- **Several Deck users on one host account.** Rejected: per-user permissions would be cosmetic; any user with a terminal is `qika`, i.e. root-equivalent.
- **Roles enforced only in Deck.** Rejected for the same reason: the SSH channel is the real permission boundary.

## Security considerations

- Multiple SSH keys and connections multiply secrets to protect and rotate.
- Cross-user leaks: thumbnail cache, WebSocket routing, monitor data (host-wide anyway), audit visibility.
- The `docker` group must not be given to the extra host accounts, or the separation is void.

## Open questions

- Who would the extra users be, and do they need a terminal at all?
- Is the separation worth one SSH connection per user?
- Migration of the single-row `users` table and of existing sessions.

## Before acceptance

- A concrete need from the user.
- ADR-0002, ADR-0003, ADR-0004, ADR-0005, ADR-0011 amended.
- Tests proving one user cannot read another user's files, terminals, sessions or thumbnails.

## Changelog

- 2026-12-05: Proposed.
