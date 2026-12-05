# ADR-0004: Auth layers and proxy trust

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0002 (attackers 2 and 3), ADR-0005 (sessions and sudo), ADR-0010 (login events audited), ADR-0016 (Caddy and secrets wiring). `docs/AUTHELIA.md` documents the proxy contract and must agree with this ADR.

## Context

Authelia (TOTP + WebAuthn) runs beside the shared Caddy and protects `deck.itsqika.com` via `forward_auth`. Deck sits on the shared Docker network `web`, which other containers also join, so a request that claims to come from Caddy may not. A stolen Authelia session must not be enough to reach a root-equivalent shell.

## Decision

**Layer A, proxy identity (Authelia).**

1. Identity headers `Remote-User`, `Remote-Email`, `Remote-Groups` are accepted only if both hold:
   - the TCP peer (socket `remoteAddress`, never `X-Forwarded-For`) is inside `TRUSTED_PROXY_CIDRS`, and
   - `X-Deck-Proxy-Secret` equals the secret read from `PROXY_SHARED_SECRET_FILE` (timing-safe compare). Caddy injects it with `header_up`.
2. Otherwise these four headers are stripped before any handler runs.
3. `Remote-User` must be in `ALLOWED_USERS`.
4. Without a valid proxy identity every route except `/healthz` returns 403, **static files included**.
5. Fastify `trustProxy` is set to `TRUSTED_PROXY_CIDRS` so the client IP used for rate limits and audit comes from Caddy's `X-Forwarded-For` only when the peer is Caddy. Caddy must set `trusted_proxies` to Cloudflare's ranges and `client_ip_headers CF-Connecting-IP` (documented in `docs/DEPLOY.md` and `docs/AUTHELIA.md`).
6. `DEV_AUTH=<username>` stands in for Layer A in development, as if Authelia had asserted that user. It is honored only when `NODE_ENV=development`. If `DEV_AUTH` is set and `NODE_ENV` is anything else, the process refuses to start.

**Layer B, Deck's own login.**

7. Deck has its own password: argon2id, memory 64 MiB, time cost 3, parallelism 1. Layer B is always required, including in development and E2E. Authelia headers alone never grant access.
8. Login takes username and password. Unknown usernames run a dummy argon2 verify so timing is equal. The only error text is "Invalid credentials".
9. Throttling, per IP and per username: the first 3 failures are free, then a lockout of `2^(n-3)` seconds capped at 15 minutes, answered with 429 and `Retry-After`. Success resets the counter. A global per-IP token bucket limits all requests.
10. CLI (`node dist/cli.js`, `npm run cli` in dev): `user:set-password`, `user:show`, `sessions:list`, `sessions:revoke-all`, `audit:verify`, `config:check`. Passwords are read from an interactive prompt with echo off, or from stdin; never from argv. CLI actions are audited.

The Authelia side (`policy: two_factor` for `deck.itsqika.com`, no bypass rules, default policy deny, short inactivity, `remember_me` off, secret generation and rotation) is documented in `docs/AUTHELIA.md`, not implemented here.

## Alternatives

- **Trust headers by source IP only.** Rejected: any container on `web` shares the subnet with Caddy.
- **Trust headers by shared secret only.** Rejected: a leaked secret would be enough from anywhere; both checks are cheap.
- **Take client IP from `X-Forwarded-For` unconditionally.** Rejected: spoofable, defeats rate limits and audit.
- **Authelia only, no Deck password.** Rejected: see ADR-0002 attacker 2.
- **mTLS between Caddy and Deck.** Rejected for phase 1: needs a private CA and cert rotation on the shared Caddy for one app; the secret header plus CIDR gives comparable assurance on a private Docker network.
- **bcrypt or scrypt.** Rejected: argon2id is memory-hard and named in the brief.

## Consequences

- Deck returns 403 for everything (even the UI) when reached directly, which makes misconfigured Caddy obvious.
- The model depends on `TRUSTED_PROXY_CIDRS` covering only Caddy's address on `web` and on the secret file staying private. Rotation is a restart of both Caddy and Deck.
- Each argon2 verify costs 64 MiB for its duration; lockouts bound how often an attacker can trigger it.
- The per-username lockout lets an attacker who can pass Layer A lock the real user out for up to 15 minutes. Accepted.

## Where it lives

`apps/server/src/auth/proxy.ts` (header trust), `apps/server/src/auth/password.ts` (argon2id), `apps/server/src/auth/ratelimit.ts` (login backoff, token bucket), `apps/server/src/auth/routes.ts` (login), `apps/server/src/http/app.ts` (403 gate, `trustProxy`), `apps/server/src/cli.ts`, `apps/server/src/config.ts` (`DEV_AUTH` refusal), `docs/AUTHELIA.md`, `deploy/Caddyfile.snippet`.

## How to verify

- `apps/server/src/auth/proxy.test.ts`: forged headers from a non-proxy peer rejected; right peer with wrong secret rejected; user not in `ALLOWED_USERS` rejected.
- `apps/server/src/auth/ratelimit.test.ts`: free attempts, backoff growth, 15 min cap, reset on success.
- `apps/server/src/config.test.ts`: `DEV_AUTH` with `NODE_ENV=production` refuses to start.
- `apps/server/test/integration/auth.test.ts`: a request with forged `Remote-User` from a non-proxy address gets 403, static files included.
- `e2e/tests/auth.spec.ts`: login, wrong password, lock.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: without a valid proxy identity, static files (not only `/api`) also return 403; `/healthz` is the only exception.
- 2026-12-05: deviation from brief: `DEV_AUTH` is defined as a username standing in for Layer A only; Layer B is still required in development.
