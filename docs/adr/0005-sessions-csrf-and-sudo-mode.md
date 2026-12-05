# ADR-0005: Sessions, CSRF and sudo mode

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0004 (login and throttling), ADR-0006 and ADR-0007 (sudo-gated file actions), ADR-0008 (terminal creation, WebSocket closing), ADR-0010 (events audited), ADR-0011 (`sessions` table), ADR-0012 (lock screen, sudo badge)

## Context

After login, Deck needs a session that is hard to steal, cannot be ridden by another site, expires on its own, and asks again for the password before the most dangerous actions.

## Decision

**Session token and cookie.**

1. Token: 256 random bits, base64url. Only `sha256(token)` is stored (`sessions.token_hash`). Each session also has an internal id (uuid) used to track its WebSockets.
2. Cookie `__Host-deck_sid`: `HttpOnly; Secure; SameSite=Strict; Path=/`. With `COOKIE_SECURE=false` (development only, refused in production) the cookie is `deck_sid` without `Secure`, because the `__Host-` prefix requires `Secure`.
3. Idle timeout `SESSION_IDLE_MINUTES` (15), absolute lifetime `SESSION_ABSOLUTE_HOURS` (12). `last_seen` is touched on authenticated HTTP requests, except `GET /api/auth/state`, which the UI polls for countdowns.
4. The token rotates on login and on entering sudo mode. Rotation keeps `created_at`, so the absolute lifetime is never extended.
5. Logout and `sessions:revoke-all` delete sessions. "Lock" is logout.
6. A janitor runs every 15 s: it expires sessions past either limit, writes `session.expire` to the audit log, and closes that session's WebSockets immediately.
7. Any 401 makes the UI show the Deck lock screen (ADR-0012), never Authelia's page.

**CSRF.**

8. `POST`, `PUT`, `PATCH`, `DELETE` require `X-Deck: 1` **and** `Origin` exactly equal to `ORIGIN`. WebSocket upgrades check `Origin` too. Deck sends no CORS headers at all.

**Sudo mode.**

9. Entering sudo mode means re-entering the Deck password. It sets `sudo_until = now + SUDO_MODE_MINUTES` (10) and rotates the token.
10. Its limiter is keyed by session and stricter than login: backoff starts at the first failure. 5 consecutive failures revoke the session.
11. A "drop sudo" endpoint clears `sudo_until`. The UI shows a countdown badge and a drop button.
12. Sudo mode is required for: creating a terminal, emptying the trash or permanently deleting a trash item, `chmod`, and any write outside `SAFE_WRITE_ROOTS` (including restoring from trash into such a place). Without it these return 403 with `{"sudoRequired": true}`.
13. Listing the trash and restoring into `SAFE_WRITE_ROOTS` do **not** need sudo mode. Brief §5.3's list is taken as authoritative over the sentence in §4.3 that puts `GET /trash` and restore behind sudo.
14. Reattaching to an existing terminal does not need sudo mode (ADR-0008).

## Alternatives

- **JWT or signed stateless cookies.** Rejected: revocation and idle timeout need server state anyway.
- **Synchronizer or double-submit CSRF token.** Rejected: a same-origin SPA with `SameSite=Strict`, a custom header (which forces a CORS preflight that Deck never approves) and an exact `Origin` check covers CSRF without token plumbing.
- **Keep the token when entering sudo mode.** Rejected: rotation limits the value of a token captured before elevation.
- **Sudo for trash listing and restore.** Rejected: both are non-destructive and inside safe roots; requiring sudo would push users to keep sudo on longer.
- **WebAuthn for step-up.** Rejected for phase 1: Authelia already does WebAuthn; Deck has no WebAuthn stack.

## Consequences

- A stolen cookie works for at most 15 idle minutes and 12 hours total, and it cannot create a terminal without the password.
- Locking ends terminal WebSockets, but the tmux sessions keep running on the host.
- 5 wrong sudo attempts log the user out; that is intended.
- `GET /api/auth/state` does not keep a session alive, so an open tab does not defeat the idle timeout.

## Where it lives

`apps/server/src/auth/sessions.ts` (tokens, rotation, expiry, janitor), `apps/server/src/auth/ratelimit.ts` (sudo limiter), `apps/server/src/auth/routes.ts` (login, logout, state, sudo, drop sudo), `apps/server/src/http/app.ts` (CSRF hook), `packages/shared/src/constants.ts` (`CSRF_HEADER`, cookie names), `apps/web/src/shell/{LockScreen,SudoDialog}.tsx`, `apps/web/src/api/client.ts`.

## How to verify

- `apps/server/src/auth/sessions.test.ts`: idle and absolute expiry, rotation keeps `created_at`, sudo window, revoke-all.
- `apps/server/src/auth/ratelimit.test.ts`: sudo backoff from first failure, revoke after 5.
- `apps/server/src/http/app.test.ts`: missing `X-Deck`, wrong `Origin`, cross-origin WebSocket upgrade all rejected.
- `apps/server/test/integration/auth.test.ts`: session expiry closes open WebSockets.
- `e2e/tests/sudo.spec.ts`: sudo gates on terminal creation and empty trash; badge countdown and drop.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: trash listing and restore into safe roots do not require sudo mode (§5.3 read as authoritative over §4.3).
- 2026-12-05: deviation from brief: with `COOKIE_SECURE=false` (development only) the cookie is named `deck_sid`, since `__Host-` requires `Secure`.
- 2026-12-05: deviation from brief: 5 consecutive failed sudo attempts revoke the session (not in brief).
