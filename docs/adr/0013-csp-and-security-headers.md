# ADR-0013: CSP and security headers

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0002 (attacker-controlled file data), ADR-0006 (`/raw` sandbox CSP), ADR-0008 (xterm), ADR-0012 (no inline script), ADR-0019 (no third-party origins)

## Context

Deck serves host files from its own origin and runs a root-equivalent terminal. Script injection on the origin would be catastrophic. The brief allows `style-src 'unsafe-inline'` only if xterm or CodeMirror demonstrably need it.

## Decision

**Headers on every response:**

| Header                         | Value                                                                                                                                                                                                                                                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Security-Policy`      | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' wss://<host of ORIGIN>; font-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'` |
| `Strict-Transport-Security`    | `max-age=63072000; includeSubDomains` (2 years)                                                                                                                                                                                                                                                    |
| `X-Content-Type-Options`       | `nosniff`                                                                                                                                                                                                                                                                                          |
| `Referrer-Policy`              | `no-referrer`                                                                                                                                                                                                                                                                                      |
| `Permissions-Policy`           | every feature denied except those the UI uses (fullscreen for the viewer and media player, clipboard for the terminal), which are allowed for `self` only                                                                                                                                          |
| `Cross-Origin-Opener-Policy`   | `same-origin`                                                                                                                                                                                                                                                                                      |
| `Cross-Origin-Resource-Policy` | `same-origin`                                                                                                                                                                                                                                                                                      |

`/api/fs/raw` additionally sends `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'` (ADR-0006).

**Why `style-src 'unsafe-inline'`.** xterm.js 6.0.0 creates `<style>` elements at runtime and offers no nonce option. In `node_modules/@xterm/xterm/lib/xterm.mjs`: the viewport sets `this._styleElement = ...createElement("style")`; the DOM renderer creates `this._dimensionsStyleElement` and, in `_injectCss`, `this._themeStyleElement`, both via `this._document.createElement("style")`. A CSP without `'unsafe-inline'` blocks those styles and breaks rendering. CodeMirror's `style-mod` (`node_modules/style-mod/src/style-mod.js`, `StyleSet` constructor around L117-127) uses `adoptedStyleSheets` only for roots without a `head` (shadow roots); for a normal document it creates a `<style>` element, which accepts a nonce (`EditorView.cspNonce`). Deck does not use that nonce: a nonce in `style-src` makes browsers ignore `'unsafe-inline'`, which xterm needs. Inline **scripts** stay forbidden.

`connect-src` lists `wss://<host>` explicitly because Safari has not always matched `'self'` to WebSocket URLs.

**Caching:**

- Vite content-hashed assets: `Cache-Control: public, max-age=31536000, immutable`.
- HTML: `Cache-Control: no-cache, no-transform` (Cloudflare rewrites and caches HTML otherwise; all asset URLs are versioned).
- `/api/*`: `Cache-Control: no-store`.

**Rendering rule:** host data (names, paths, output) is rendered as text, never as HTML (ADR-0012). No inline scripts, no `eval`, no inline event handlers anywhere.

## Alternatives

- **Nonce-based `style-src`.** Rejected: xterm gives no hook to set a nonce on its style elements.
- **Hash-based `style-src`.** Rejected: xterm's style content depends on theme and dimensions at runtime.
- **Patch xterm.** Rejected: maintaining a fork of a security-sensitive component.
- **`'unsafe-inline'` only on the terminal route.** Rejected: the SPA has one HTML document; CSP is per document.

## Consequences

- CSS injection remains possible if an attacker can insert markup, but script cannot run, and React text rendering prevents markup insertion in the first place.
- Permissions-Policy must be updated when the UI starts using a new browser feature.
- Changing the domain means `ORIGIN` must change, since `connect-src` derives from it.

## Where it lives

`apps/server/src/http/security.ts` (headers), `apps/server/src/http/static.ts` (cache headers), `apps/server/src/fs/routes.ts` (`/raw` CSP), `apps/web/index.html` (no inline script).

## How to verify

- `apps/server/src/http/security.test.ts`: every header present with the exact value; `no-store` on `/api`.
- `e2e/tests/csp.spec.ts`: a fixture fails the test on any `securitypolicyviolation` event or console CSP error, and on any request to another origin, across all apps.

## Changelog

- 2026-12-05: Accepted.
