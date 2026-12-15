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

| Header                         | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Content-Security-Policy`      | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' wss://<host of ORIGIN>; font-src 'self'; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'` (`ws://` instead of `wss://` when `ORIGIN` is plain `http`, development only; plus `frame-src` with the origins in `HERMES_URL` and `VSCODE_URL` that are set, ADR-0023) |
| `Strict-Transport-Security`    | `max-age=63072000; includeSubDomains` (2 years)                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `X-Content-Type-Options`       | `nosniff`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `Referrer-Policy`              | `no-referrer`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Permissions-Policy`           | every feature denied except those the UI uses (fullscreen for the viewer, media player and Second Screen, picture-in-picture for the media player, clipboard read and write for the terminal, display capture for Second Screen, ADR-0025), which are allowed for `self` only; clipboard read and write also for each framed app's origin that is set (ADR-0023)                                                                                                                                 |
| `Cross-Origin-Opener-Policy`   | `same-origin`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Cross-Origin-Resource-Policy` | `same-origin`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `X-Frame-Options`              | `DENY` (for browsers that ignore `frame-ancestors`)                                                                                                                                                                                                                                                                                                                                                                                                                                              |

`/api/fs/raw` and `/api/fs/zip` instead send `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'` (ADR-0006).

**Why `style-src 'unsafe-inline'`.** xterm.js 6.0.0 creates `<style>` elements at runtime and offers no nonce option. In `node_modules/@xterm/xterm/lib/xterm.mjs`: the viewport sets `this._styleElement = ...createElement("style")`; the DOM renderer creates `this._dimensionsStyleElement` and, in `_injectCss`, `this._themeStyleElement`, both via `this._document.createElement("style")`. A CSP without `'unsafe-inline'` blocks those styles and breaks rendering. React `style` attributes (window geometry, virtualized rows, viewer transforms, monitor bars) are inline styles too and are covered by the same keyword. CodeMirror's `style-mod` (`node_modules/style-mod/src/style-mod.js`, `StyleSet` constructor around L117-127) uses `adoptedStyleSheets` only for roots without a `head` (shadow roots); for a normal document it creates a `<style>` element, which accepts a nonce (`EditorView.cspNonce`). Deck does not use that nonce: a nonce in `style-src` makes browsers ignore `'unsafe-inline'`, which xterm needs. Inline **scripts** stay forbidden.

**No runtime code generation.** zod 4 probes `new Function('')` to decide whether to JIT-compile schemas, which `script-src 'self'` reports as a violation. `packages/shared/src/api.ts` calls `z.config({ jitless: true })` before any schema is built, so the probe never runs in the browser or the server.

`connect-src` lists `wss://<host>` explicitly because Safari has not always matched `'self'` to WebSocket URLs.

**Caching:**

- Vite content-hashed assets (`/assets/`): `Cache-Control: public, max-age=31536000, immutable`.
- HTML and every other static file (manifest, icons): `Cache-Control: no-cache, no-transform` (Cloudflare rewrites and caches HTML otherwise; all asset URLs are versioned).
- `/api/*` and `/healthz`: `Cache-Control: no-store`.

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

`apps/server/src/http/security.ts` (headers), `apps/server/src/http/app.ts` (security hook on every request, static serving and cache headers), `apps/server/src/fs/routes.ts` (`/raw` and `/zip` CSP), `packages/shared/src/api.ts` (`jitless`), `apps/web/index.html` (no inline script).

## How to verify

- `apps/server/test/unit/http.test.ts` ("security headers"): CSP directives, HSTS, `nosniff`, `Referrer-Policy`, COOP, CORP, `Permissions-Policy`, `no-store` on `/api`, no CORS header. There is no `security.test.ts`.
- `e2e/tests/csp.spec.ts`: headers on the app shell; Files, System Monitor, Audit Log and Settings open with no violation; no service worker; SVG and HTML polyglots served from `/raw` are sandboxed and run no script.
- `e2e/fixtures.ts` (auto `guard` fixture): every E2E test fails on a `securitypolicyviolation` event, a console CSP error, or a request to another origin.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: `style-src 'self' 'unsafe-inline'` is kept because xterm.js injects `<style>` elements without nonce support and the React UI uses `style` attributes.
- 2026-12-05: zod runs with `z.config({ jitless: true })` (`packages/shared/src/api.ts`) so its `Function()` probe never trips the CSP.
- 2026-12-05: CSP table adds `manifest-src 'self'` and the `ws://` development case; `X-Frame-Options: DENY` and picture-in-picture documented; `/zip` carries the sandbox CSP; "Where it lives" and "How to verify" name files that exist (no `http/static.ts`, no `security.test.ts`).
- 2026-12-06: `frame-src` and clipboard delegation for the optional Hermes origin (ADR-0023); without `HERMES_URL` the headers are unchanged.
- 2026-12-09: the same for the optional VS Code and OpenCode origins (`VSCODE_URL`, `OPENCODE_URL`). Without any of the three variables the headers are unchanged.
- 2026-12-09: `OPENCODE_URL` removed with the OpenCode window (ADR-0023).
- 2026-12-15: `display-capture=(self)` for the Second Screen app (ADR-0025); it was `display-capture=()`.
