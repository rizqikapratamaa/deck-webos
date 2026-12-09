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
2. Cookie `__Host-deck_sid`: `HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=<absolute lifetime>`. The cookie survives a browser restart; the server still enforces both limits. With `COOKIE_SECURE=false` (development only, refused in production) the cookie is `deck_sid` without `Secure`, because the `__Host-` prefix requires `Secure`.
3. Idle timeout `SESSION_IDLE_MINUTES` (15), absolute lifetime `SESSION_ABSOLUTE_HOURS` (12). `last_seen` is touched (written at most every 10 s) on authenticated HTTP requests, except `GET /api/auth/state`, which the UI polls for countdowns, and on terminal input frames, since typing is activity.
4. The token rotates on login and on entering sudo mode. Rotation keeps `created_at`, so the absolute lifetime is never extended.
5. Logout and `sessions:revoke-all` delete sessions. "Lock" is logout.
6. A janitor runs every 15 s: it expires sessions past either limit, writes `session.expire` to the audit log, and closes that session's WebSockets immediately (close code 4401). A request that presents an idle or expired session gets the same treatment at once.
7. Any 401 makes the UI show the Deck lock screen (ADR-0012), never Authelia's page.

**CSRF.**

8. `POST`, `PUT`, `PATCH`, `DELETE` require `X-Deck: 1` **and** `Origin` exactly equal to `ORIGIN`. WebSocket upgrades check `Origin` too. Deck sends no CORS headers at all.

**Sudo mode.**

9. Entering sudo mode means re-entering the Deck password. It sets `sudo_until = now + SUDO_MODE_MINUTES` (10), never past the session's absolute expiry, and rotates the token.
10. Its limiter is keyed by session and stricter than login: backoff starts at the first failure (2 s, doubling up to 5 minutes). 5 consecutive failures revoke the session.
11. `POST /api/auth/sudo/drop` clears `sudo_until`. The menu bar shows a countdown badge; clicking it drops sudo mode.
12. Sudo mode is required for: creating a terminal (`POST /api/term`), emptying the trash (`POST /api/fs/trash/empty`) or permanently deleting a trash item (`POST /api/fs/trash/delete`), `chmod`, and any write outside `SAFE_WRITE_ROOTS` (including restoring from trash into such a place). Without it these return 403 with `{"error": "sudo_required", "sudoRequired": true}`; the UI then opens the sudo prompt and retries once.
13. Listing the trash and restoring into `SAFE_WRITE_ROOTS` do **not** need sudo mode. Brief §5.3's list is taken as authoritative over the sentence in §4.3 that puts `GET /trash` and restore behind sudo.
14. Reattaching to an existing terminal does not need sudo mode (ADR-0008).

## Alternatives

- **JWT or signed stateless cookies.** Rejected: revocation and idle timeout need server state anyway.
- **Synchronizer or double-submit CSRF token.** Rejected: a same-origin SPA with `SameSite=Strict`, a custom header (which forces a CORS preflight that Deck never approves) and an exact `Origin` check covers CSRF without token plumbing.
- **Keep the token when entering sudo mode.** Rejected: rotation limits the value of a token captured before elevation.
- **Sudo for trash listing and restore.** Rejected: both are non-destructive and inside safe roots; requiring sudo would push users to keep sudo on longer.
- **WebAuthn for step-up.** Rejected for phase 1: Authelia already does WebAuthn; Deck has no WebAuthn stack.

## Consequences

- A stolen cookie works for at most the idle timeout and the absolute lifetime, and it cannot create a terminal without the password. With the defaults that is 15 idle minutes and 12 hours. The owner's deployment uses 12 idle hours, 7 days and 60 minutes of sudo mode. An attached terminal that receives input keeps the session from idling out.
- Locking ends terminal WebSockets, but the tmux sessions keep running on the host.
- 5 wrong sudo attempts log the user out; that is intended.
- `GET /api/auth/state` does not keep a session alive, so an open tab does not defeat the idle timeout.

## Where it lives

`apps/server/src/auth/sessions.ts` (tokens, rotation, expiry, janitor), `apps/server/src/auth/ratelimit.ts` (sudo limiter), `apps/server/src/auth/routes.ts` (login, logout, state, sudo, drop sudo), `apps/server/src/http/app.ts` (session lookup, `requireSudo`), `apps/server/src/http/security.ts` (`csrfViolation`, `wsOriginOk`), `apps/server/src/http/sockets.ts` (WebSockets per session), `apps/server/src/services.ts` (15 s expiry job), `packages/shared/src/constants.ts` (`CSRF_HEADER`, cookie names), `apps/web/src/shell/{LockScreen,SudoDialog,MenuBar}.tsx`, `apps/web/src/stores/auth.ts`, `apps/web/src/api/client.ts`.

## How to verify

- `apps/server/src/auth/sessions.test.ts`: idle and absolute expiry, rotation keeps `created_at`, sudo window, revoke-all.
- `apps/server/src/auth/ratelimit.test.ts`: backoff growth, cap, reset, forgetting.
- `apps/server/test/unit/http.test.ts` ("login, CSRF, sessions"): missing `X-Deck` and wrong `Origin` rejected; `__Host-` cookie flags; terminal creation gated by sudo; sudo rotates the cookie and invalidates the old one; 5 wrong sudo passwords revoke the session; logout revokes.
- `apps/server/test/integration/term.test.ts`: a WebSocket from a foreign `Origin` is rejected; ending the session closes its terminal WebSockets.
- `e2e/tests/sudo.spec.ts`: `chmod` and terminal creation gated by sudo, wrong password refused, badge visible and drop. `e2e/tests/trash.spec.ts`: permanent delete needs sudo.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: trash listing and restore into safe roots do not require sudo mode (§5.3 read as authoritative over §4.3).
- 2026-12-05: deviation from brief: with `COOKIE_SECURE=false` (development only) the cookie is named `deck_sid`, since `__Host-` requires `Secure`.
- 2026-12-05: deviation from brief: 5 consecutive failed sudo attempts revoke the session (not in brief).
- 2026-12-05: endpoints, limiter numbers, the sudo expiry cap and terminal input as activity documented; "How to verify" names the tests that exist (`test/unit/http.test.ts`, integration `term.test.ts`; no `app.test.ts` or integration `auth.test.ts`).
- 2026-12-09: the cookie gets `Max-Age` (the absolute lifetime), so a browser restart no longer logs out. At the owner's request the production `.env` sets `SESSION_IDLE_MINUTES=720`, `SESSION_ABSOLUTE_HOURS=168` and `SUDO_MODE_MINUTES=60`. Deck is the owner's personal workspace, and logging in once a week is the goal. The defaults are unchanged.
