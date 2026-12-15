# ADR-0002: Threat model and trust boundaries

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0003, ADR-0004, ADR-0005, ADR-0006, ADR-0010, ADR-0013, ADR-0016, ADR-0017. `docs/SECURITY.md` expands this ADR and must agree with it.

## Context

A browser terminal is remote code execution as `qika`, who is in the `docker` group (root-equivalent). Deck must be safe enough that its existence does not weaken the host.

## Decision

**Assets**, most valuable first: control of the host account (and through `docker`, root); file contents under `FS_ROOTS`; the SSH private key (`/run/secrets/deck_ssh_key`); the proxy shared secret; Deck session tokens; the Deck password hash; integrity of the audit log.

**Attackers considered:**

1. Anonymous internet client hitting `deck.itsqika.com`.
2. Someone with a stolen or phished Authelia session but not the Deck password.
3. A compromised container on the shared Docker network `web` (for example another app) that can reach Deck directly.
4. Attacker-controlled data on disk: file names, file contents, SVGs, HTML files, symlinks placed by any process on the host.
5. A malicious or compromised npm dependency.
6. A stolen unlocked browser session (laptop or phone left open).
7. Cloudflare, which terminates TLS and sees all traffic (accepted, not defended against).

**Trust boundaries and the control at each:**

| Boundary                           | Control                                                                                                                                 | ADR        |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Browser to Cloudflare/Caddy        | TLS, Authelia `two_factor` via `forward_auth`                                                                                           | 0004       |
| Caddy to Deck (network `web`)      | TCP peer in `TRUSTED_PROXY_CIDRS` AND `X-Deck-Proxy-Secret` match; otherwise 403                                                        | 0004       |
| Request to Deck session            | Deck password (argon2id), `__Host-` cookie, CSRF header + Origin, sudo mode for dangerous actions                                       | 0004, 0005 |
| Deck to host                       | One SSH connection, pinned host key, `restrict,pty,from=` key, argv quoting                                                             | 0003       |
| Host data to browser               | `resolvePath` roots check, attachment by default, CSP sandbox on `/raw`, names rendered as text                                         | 0006, 0013 |
| Container to host kernel           | read-only rootfs, uid 1001, `cap_drop: ALL`, no `docker.sock`, no host mounts                                                           | 0016       |
| Dependencies to runtime            | exact pins, `ignore-scripts`, license and audit checks                                                                                  | 0017       |
| Browser to browser (Second Screen) | signalling only over a Deck session's WebSocket, WebRTC DTLS-SRTP, no ICE servers (same network only), viewer count shown to the sharer | 0025       |

**Global rules:**

- Security wins over features; the trade-off goes into an ADR.
- Never log passwords, tokens, cookies, SSH keys, the proxy secret, file contents, or terminal input/output. Logs carry action, path, result and ids only.
- Secrets are read from files under `/run/secrets/*`, never from environment variables or argv.
- Every state change that matters is in the hash-chained audit log (ADR-0010).
- Every file name, path and command output from the host is untrusted data: rendered as text, never as HTML.

## Alternatives

- **Rely on Authelia alone.** Rejected: one stolen Authelia session would give a root shell. Layer B (Deck's own password) contains that.
- **Mount the host filesystem or `docker.sock` into the container.** Rejected: a container compromise would become host root (ADR-0003).
- **Defend against Cloudflare.** Rejected as out of scope: it would require dropping the proxied DNS setup the user runs for every app.

## Consequences

Residual risks, stated honestly:

- The SSH user is in `docker`. Anyone who gets a terminal (Deck password + Authelia + sudo mode) is effectively root on the host.
- The Containers app (ADR-0100) shows every container's logs to an unlocked session without sudo mode; logs can hold other apps' secrets. Container names are attacker-influenced and are shown only as text.
- A stolen unlocked session can read and download every file under `FS_ROOTS` until idle timeout (15 min) or absolute lifetime (12 h); sudo mode limits only the most dangerous actions.
- Proxy-header trust depends on the secret staying secret and on `TRUSTED_PROXY_CIDRS` matching only Caddy; a container on `web` that steals the secret still needs the Deck password.
- Cloudflare sees all traffic in clear text, including file downloads and terminal data.
- A compromised dependency running inside the Deck process holds the SSH key in memory.

## Where it lives

`docs/SECURITY.md` (threat model, controls table, residual risks, incident checklist), `apps/server/src/log.ts` (request serializer and redaction), `apps/server/src/config.ts` (secret files, `publicView`), plus the files named in each linked ADR.

## How to verify

- Review `apps/server/src/log.ts`: requests are logged as method and path only (no query string, no headers), and `password`, `token` and `ticket` keys are redacted. There is no `log.test.ts` yet.
- `apps/server/src/auth/proxy.test.ts` and `apps/server/test/unit/http.test.ts`: forged proxy headers from a non-proxy peer are rejected.
- `e2e/tests/csp.spec.ts` with the guard fixture in `e2e/fixtures.ts`: zero CSP violations and zero off-origin requests.
- Review: `docs/SECURITY.md` controls table matches the table above.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: "How to verify" names the tests that exist (`test/unit/http.test.ts`; no `log.test.ts` or integration `auth.test.ts`).
- 2026-12-06: read-only Containers app added to the consequences (ADR-0100).
- 2026-12-15: Second Screen adds a browser-to-browser boundary (ADR-0025).
