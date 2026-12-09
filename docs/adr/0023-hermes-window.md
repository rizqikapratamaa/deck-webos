# ADR-0023: Framed apps (Hermes, VS Code, OpenCode)

## Status

Accepted

## Date

2026-12-06

## Related

ADR-0001 (scope: a feature beyond the brief's section 2.1), ADR-0002 (trust boundaries), ADR-0004 (Authelia in front), ADR-0012 (app registry), ADR-0013 (CSP and Permissions-Policy), ADR-0019 (no third-party origins).

## Context

The owner runs Hermes Agent on the same server (`hermes-gateway` user service, as `qika`). Its gateway can serve a browser workspace, the Webapp, with its own sign-in (`hermes dashboard password`). The owner asked to use it from inside Deck, as a window.

On 2026-12-09 the owner asked for two more, to use Deck as a personal coding workspace from any device: VS Code (Microsoft's `code serve-web`) and OpenCode's web UI, the same UI as OpenCode's desktop app, where the owner signs in to AI subscriptions.

Each app acts on the host as `qika`, who is in the `docker` group: whoever controls one is close to root, as with Deck. None is Deck's code, and their pages must not run in Deck's origin, where they could call Deck's API with Deck's cookie.

## Decision

Deviation from brief: the owner asked for features outside section 2.1, Hermes on 2026-12-05 and VS Code and OpenCode on 2026-12-09.

1. **Separate origins.** Each app is served at its own origin by Caddy, behind Authelia two-factor for `user:qika`, then the app's own sign-in:
   - `HERMES_URL`, here `https://hermes.itsqika.com`;
   - `VSCODE_URL`, here `https://code.itsqika.com`, with a connection token that Caddy adds after Authelia;
   - `OPENCODE_URL`, here `https://opencode.itsqika.com`, with basic auth. Its API calls carry only that password, no cookies. Requests with Basic credentials therefore skip Authelia, and Caddy checks the password against a bcrypt hash.

   Deck never proxies, fetches or authenticates to these apps. It shares no secret or cookie with them.

2. **Optional.** Each variable is empty by default. A variable that is set must be a bare `https` origin and not Deck's own origin; otherwise Deck does not start. Plain `http` is allowed only outside production. An app without its variable is absent from the dock and the command palette, and its origin is not in `frame-src`.
3. **Windows.** The apps `hermes`, `vscode` and `opencode` each have a dock icon and are singletons. Each is an `<iframe>` of its origin, with a toolbar: the origin, Reload, and Open in a new tab. All three use one component, `FrameApp`. `GET /api/auth/state` returns `embeds`, the configured origins by app, and only to an unlocked session.
4. **Frame limits.** The iframe has these attributes:
   - `sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"`, so an app cannot navigate Deck's page;
   - `referrerpolicy="no-referrer"`;
   - `allow="clipboard-read; clipboard-write"` and nothing more.
5. **Deck's headers.** CSP gains `frame-src` with the configured origins and nothing else. `frame-ancestors 'none'` stays, so Deck itself is still never framed. Permissions-Policy delegates clipboard read and write to those origins. Every other feature stays `self` or off: for example, Hermes's microphone input does not work inside Deck.
6. **The apps' headers.** The Caddy snippet `deck_framed_app` sets every app's `frame-ancestors` to `'self' https://deck.itsqika.com`:
   - Where the app sends `frame-ancestors`, Caddy rewrites that directive in the app's own CSP.
   - Where the app sends no CSP, Caddy adds one with only that directive.
   - Caddy drops `X-Frame-Options`.

   Adding a second CSP header is not enough: with several policies every one applies, and Hermes's Webapp page sends `frame-ancestors 'none'`, which left the window blank.

7. **Network.** Each app binds to `172.19.0.1`, the host side of the Docker network `web`: Hermes on 9120, VS Code on 9130, OpenCode on 9140. A UFW rule per port lets only that subnet (`172.19.0.0/16`) in. Only the host and containers on `web` can reach the ports, and anything there that skips Caddy still meets the app's own sign-in. Setup steps: `docs/EMBEDDED-APPS.md`.
8. **Licences.** VS Code serve-web runs under the VS Code Server licence (single user, no hosting for others), which the owner accepted on 2026-12-09. OpenCode is MIT.

## Alternatives

- **Proxy Hermes through Deck (same origin).** Rejected: Hermes's scripts would run in Deck's origin, with Deck's cookie and API.
- **A link that opens Hermes in a tab.** Kept as the toolbar button, but the owner asked for a window.
- **Deck's own UI over Hermes's API.** Rejected: a second client to build and keep in step with Hermes.
- **code-server instead of VS Code serve-web.** Offered; the owner chose Microsoft's build for the official extension Marketplace (for example GitHub Copilot).
- **One generic "framed URL" setting.** Rejected: a fixed list of three keeps names, icons and the CSP reviewable.

## Consequences

- Each app is root-equivalent. It is guarded by Authelia two-factor and its own sign-in, not by Deck's password, sudo mode or idle lock. Locking Deck does not sign out of any of them, and their actions are not in Deck's audit log. A terminal in VS Code or OpenCode is a shell that needs no sudo mode.
- The frame works only while the Authelia session is valid. Deck itself is behind the same session, so normally it is. Authelia's sign-in page cannot be framed, so after expiry the window stays blank until Deck is reloaded.
- The framed apps load what they need inside their own frames, under their own CSP:
  - VS Code loads webviews and the extension Marketplace from Microsoft;
  - OpenCode calls the AI providers the owner signs in to.

  Deck's own page still loads nothing from a third party (ADR-0019).

- An app page that rewrites cannot reach still shows blank inside Deck. Open in a new tab is the fallback.
- Deck's CSP is fixed when its page loads. An app whose URL is set later is blocked until Deck reloads. The window catches the `securitypolicyviolation` event and offers **Reload Deck** instead of a white frame.
- The E2E suite runs with all three variables empty: its guard fails on any request to another origin, and no app runs in CI. The frames themselves are checked by hand after deploy.

## Where it lives

- `apps/web/src/apps/frame/**`: `FrameApp`.
- `apps/web/src/apps/registry.ts`: the `hermes`, `vscode` and `opencode` entries, and `appAvailable`.
- `apps/web/src/shell/{Dock,CommandPalette}.tsx`: an app without its URL is hidden.
- `apps/web/src/wm/{reducer,store}.ts`: the app ids.
- `apps/server/src/config.ts`: `EMBED_ENV` and the three URL variables.
- `apps/server/src/http/security.ts`: `frame-src` and `permissionsPolicy`.
- `apps/server/src/auth/routes.ts` and `packages/shared/src/api.ts`: `embeds`, `EMBED_APPS`.
- `docs/EMBEDDED-APPS.md`: setup.

The Caddy snippet `deck_framed_app` and the Authelia rule are in the homeserver-infra repository. The `systemd --user` units are on the server.

## How to verify

- `apps/server/test/unit/config.test.ts` checks these cases:
  - off by default: no `frame-src`, and the clipboard is `self` only;
  - a set origin gives `frame-src` and the clipboard to that origin only;
  - all three set give `frame-src` and the clipboard to exactly those three;
  - an error names the variable that is wrong;
  - paths, credentials, `http` in production, Deck's own origin and non-URLs are refused.
- By hand after deploy:
  - each app in the dock opens in a window and is not blank;
  - `curl -sI https://<app>.itsqika.com/` without an Authelia cookie answers 302 to `auth.itsqika.com`.

## Changelog

- 2026-12-06: Accepted.
- 2026-12-09: deviation from brief, at the owner's request: VS Code (serve-web) and OpenCode windows. The Hermes component became the generic `FrameApp`, and `hermesUrl` became `embeds`. Caddy now rewrites the app's `frame-ancestors` instead of adding a header: Hermes's Webapp page sends `frame-ancestors 'none'`, so the Hermes window was blank. The setup document moved from `docs/HERMES.md` to `docs/EMBEDDED-APPS.md`.
- 2026-12-09: a frame that Deck's loaded CSP still blocks shows a Reload Deck prompt, not a blank window.
- 2026-12-09: Caddy adds VS Code's connection token after Authelia, on requests without VS Code's cookie, so the window opens without asking for it.
- 2026-12-09: Caddy passes `Sec-Fetch-Site: same-site` to VS Code as `same-origin`. VS Code ignored its token cookie on same-site requests, which is every request from Deck's frame, and answered 403.
- 2026-12-09: on `opencode.itsqika.com`, requests that carry `Authorization: Basic` skip Authelia, and Caddy checks the OpenCode password itself. OpenCode's client sends API calls and its event stream without cookies, so Authelia redirected them and the UI showed "Can't reach this server". The owner approved the single factor for these calls.
