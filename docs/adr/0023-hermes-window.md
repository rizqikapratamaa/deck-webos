# ADR-0023: Hermes Agent window

## Status

Accepted

## Date

2026-12-06

## Related

ADR-0001 (scope: a feature beyond the brief's section 2.1), ADR-0002 (trust boundaries), ADR-0004 (Authelia in front), ADR-0012 (app registry), ADR-0013 (CSP and Permissions-Policy), ADR-0019 (no third-party origins).

## Context

The owner runs Hermes Agent on the same server (`hermes-gateway` user service, as `qika`). Its gateway can serve a browser workspace, the Webapp, with its own sign-in (`hermes dashboard password`). The owner asked to use it from inside Deck, as a window.

Hermes acts on the host as `qika`, who is in the `docker` group: whoever controls Hermes is close to root, as with Deck. Hermes is not Deck's code and its pages must not run in Deck's origin, where they could call Deck's API with Deck's cookie.

## Decision

Deviation from brief: the owner asked for a feature outside section 2.1 on 2026-12-05.

1. **Separate origin.** The Webapp is served at its own origin (`HERMES_URL`, here `https://hermes.itsqika.com`) by Caddy, behind Authelia two-factor for `user:qika`, then Hermes's own sign-in. Deck never proxies, fetches or authenticates to it, and shares no secret or cookie with it.
2. **Optional.** `HERMES_URL` is empty by default. When it is set, it must be a bare `https` origin (plain `http` only outside production) and not Deck's own origin; otherwise Deck does not start. Without it there is no Hermes app in the dock or command palette, and no `frame-src`.
3. **Window.** The **Hermes** app (`hermes`, dock icon, singleton) is an `<iframe>` of `HERMES_URL` with a toolbar: the origin, Reload, and Open in a new tab. `GET /api/auth/state` returns `hermesUrl` only to an unlocked session.
4. **Frame limits.** `sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"`: Hermes cannot navigate Deck's page. `referrerpolicy="no-referrer"`. `allow="clipboard-read; clipboard-write"` only.
5. **Deck's headers.** CSP gains `frame-src <HERMES_URL>` and nothing else; `frame-ancestors 'none'` stays, so Deck itself is still never framed. Permissions-Policy delegates clipboard read and write to that origin; every other feature stays `self` or off (Hermes's microphone input does not work inside Deck).
6. **Hermes's headers.** Caddy adds `Content-Security-Policy: frame-ancestors 'self' https://deck.itsqika.com` to Hermes's responses. It combines with Hermes's own policies: Hermes's one-use sign-in pages keep `frame-ancestors 'none'`.
7. **Network.** Hermes binds the Webapp to `172.19.0.1:9120`, the host side of the Docker network `web`, and a UFW rule lets only that subnet (`172.19.0.0/16`) reach port 9120, so only the host and containers on `web` reach it; anything there that skips Caddy still meets Hermes's sign-in. Setup steps: `docs/HERMES.md`.

## Alternatives

- **Proxy Hermes through Deck (same origin).** Rejected: Hermes's scripts would run in Deck's origin, with Deck's cookie and API.
- **A link that opens Hermes in a tab.** Kept as the toolbar button, but the owner asked for a window.
- **Deck's own UI over Hermes's API.** Rejected: a second client to build and keep in step with Hermes.

## Consequences

- Hermes is root-equivalent and is guarded by Authelia two-factor and Hermes's password, not by Deck's password, sudo mode or idle lock. Locking Deck does not sign out of Hermes, and Hermes's actions are not in Deck's audit log.
- The frame works only while the Authelia session is valid. Deck itself is behind the same session, so normally it is; Authelia's sign-in page cannot be framed, so after expiry the window stays blank until Deck is reloaded.
- Hermes pages that refuse every framer (its sign-in hand-off pages and possibly its previews) do not show inside Deck; Open in a new tab is the fallback.
- The E2E suite runs with `HERMES_URL` empty: its guard fails on any request to another origin, and no Hermes runs in CI. The frame itself is checked by hand after deploy.

## Where it lives

`apps/web/src/apps/hermes/**`, `apps/web/src/apps/registry.ts` (`hermes` entry, `appAvailable`), `apps/web/src/shell/{Dock,CommandPalette}.tsx` (hidden without `HERMES_URL`), `apps/web/src/wm/{reducer,store}.ts` (app id), `apps/server/src/config.ts` (`HERMES_URL`), `apps/server/src/http/security.ts` (`frame-src`, `permissionsPolicy`), `apps/server/src/auth/routes.ts` and `packages/shared/src/api.ts` (`hermesUrl`), `docs/HERMES.md`. The Caddy block and Authelia rule are in the homeserver-infra repository.

## How to verify

- `apps/server/test/unit/config.test.ts`: off by default (no `frame-src`, clipboard `self` only); a set origin gives `frame-src` and clipboard for that origin only; paths, credentials, `http` in production, Deck's own origin and non-URLs are refused.
- By hand after deploy: Hermes in the dock opens the Webapp in a window; `curl -sI https://hermes.itsqika.com/` without an Authelia cookie answers 302 to `auth.itsqika.com`.

## Changelog

- 2026-12-06: Accepted.
