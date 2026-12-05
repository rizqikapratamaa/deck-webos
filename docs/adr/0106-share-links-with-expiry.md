# ADR-0106: Share links with expiry

## Status

Proposed (phase 3, not built). **HIGH RISK.**

## Date

2026-12-05

## Related

ADR-0002 (threat model), ADR-0004 (two auth layers, no Authelia bypass), ADR-0005 (sudo mode), ADR-0006 (path safety, `/raw` headers), ADR-0010 (audit), ADR-0013 (headers)

## Context

The user wants to send someone a link to a file that works without signing in and stops working after a set time. Every other Deck route sits behind Authelia two-factor **and** the Deck password. A share link is by definition a path that skips both. It is the only proposed feature that lets an unauthenticated person read data from the host.

## Proposed decision (only if every control below is in place)

1. Single files only, read-only, download only. No folders, no zip, no listing, no preview pages.
2. Creating a share requires sudo mode and is audited with path, expiry and share id.
3. Token: 256 random bits in the URL path; only its sha256 is stored. Lookup is by hash.
4. Mandatory expiry, maximum 7 days, default 24 hours; optional download count limit.
5. The share binds to the file's path **and** its size and mtime at creation; if the file changes or the path no longer resolves to the same file, the link stops working.
6. Served on a separate hostname (for example `share.itsqika.com`) by a separate minimal route set in Deck, so the main origin keeps "no Authelia bypass" and cookies on `deck.itsqika.com` are never sent with share requests.
7. Response: `Content-Disposition: attachment`, `application/octet-stream`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Robots-Tag: noindex`.
8. A list of active shares with one-click revoke, and a "revoke all shares" kill switch in the CLI.
9. Every access is audited (share id, IP, result).

## Threat analysis

| Threat                             | Description                                                                                       | Needed control                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authentication bypass              | The share host must be reachable without Authelia. A bypass rule that is too wide exposes Deck.   | Separate hostname; Authelia bypass only for that host; the share route set has no other endpoint; Deck's main origin keeps `policy: two_factor`. |
| Token guessing                     | Brute-force of links.                                                                             | 256-bit tokens, global and per-IP rate limit on the share host, constant-time lookup by hash.                                                    |
| Token leakage                      | Links leak via chat previews, link unfurlers, browser history, proxy logs, Cloudflare, `Referer`. | Short expiry, download count limit, `no-referrer`, never log full URLs (Deck, Caddy access logs), unfurlers counted as downloads.                |
| Scope escape                       | Path changes after creation: symlink swap, rename, a new file at the same path.                   | Bind to path + size + mtime; `resolvePath` re-check on every access; refuse symlinks as share targets.                                           |
| Content execution on own origin    | A shared HTML/SVG file runs script on `itsqika.com`.                                              | Separate host, attachment only, `sandbox` CSP, octet-stream.                                                                                     |
| Caching by Cloudflare              | A shared file stays in the CDN cache after expiry or revoke.                                      | `Cache-Control: no-store`; a Cloudflare cache-bypass rule for the share host.                                                                    |
| Bandwidth or disk DoS              | Large file shared widely saturates the server.                                                    | Download count limit, per-IP rate limit, size cap per share.                                                                                     |
| Forgotten shares                   | Long-lived exposure nobody remembers.                                                             | Hard maximum expiry, visible list of active shares, expired rows purged.                                                                         |
| Stolen Deck session creates shares | Exfiltration channel that survives logout.                                                        | Sudo mode to create; audit; revoke-all in the CLI and in the incident checklist.                                                                 |

## Alternatives

- **Share via Authelia guest users.** Rejected: guests get a full Authelia account and still hit Deck's second layer.
- **Copy the file to a public bucket.** Rejected: third-party service and permanent copies.
- **Do not build it.** Remains a valid outcome of this ADR.

## Open questions

- Is a second hostname on the shared Caddy acceptable, and how is its bypass rule kept narrow in the infra repo?
- Default and maximum expiry, download limit and size cap?
- Should a share be tied to the creating session so `sessions:revoke-all` also revokes shares?

## Before acceptance (all must hold)

1. ADR-0002 and `docs/SECURITY.md` list share links as a new trust boundary with these residual risks.
2. ADR-0004 and `docs/AUTHELIA.md` are amended to allow exactly one bypass, for the share hostname, with tests proving the main origin still requires both layers.
3. Every control in the table above has a unit or integration test, including symlink swap and file change after creation.
4. Cloudflare cache bypass for the share host is documented in `docs/DEPLOY.md`.
5. The incident checklist includes "revoke all shares".
6. The user explicitly accepts the residual risk in writing in this ADR's Changelog.

## Changelog

- 2026-12-05: Proposed. Marked HIGH RISK.
