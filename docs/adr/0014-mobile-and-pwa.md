# ADR-0014: Mobile and PWA

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0008 (terminal mobile key bar), ADR-0012 (shell and window manager), ADR-0013 (no inline script), ADR-0019 (app icons)

## Context

The user administers the server from a phone too. Lessons from a previous app: iOS Safari ignores `user-scalable=no` and often `touch-action: none` for double-tap zoom, and overlays can cover controls in landscape. "Add to Home Screen" should give a bar-less app on iPhone.

## Decision

1. Below 768 px width the shell switches to MobileShell: one full-screen window at a time, a bottom dock and an app switcher.
2. Touch targets are at least 44 px. Layout uses `env(safe-area-inset-*)` and `100dvh`.
3. `touch-action: manipulation` on every element.
4. Zoom guard module: cancels a `touchend` that arrives within 350 ms **and** 40 px of the previous one, never when the target is inside an `input`, `textarea` or `select`; cancels `gesturestart`, `gesturechange` and `gestureend`.
5. HUD and overlay controls sit above any touch overlay in the z-index layers of `tokens.css`, so they stay tappable in landscape.
6. Terminal shows a key bar on touch devices: Esc, Tab, Ctrl, Alt, arrows, `|`, `~`, `/`, `-` (ADR-0008).
7. `manifest.webmanifest` with `display: "standalone"` and `display_override: ["standalone", "minimal-ui"]`, icons 192, 512 and maskable 512 (ADR-0019). Meta tags `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style` and `apple-mobile-web-app-title`, plus a 180 px apple-touch icon.
8. No service worker in phase 1.

## Alternatives

- **`user-scalable=no` / `maximum-scale=1`.** Rejected: ignored by iOS Safari, and blocks accessibility zoom elsewhere.
- **`touch-action: none` globally.** Rejected: unreliable on iOS and breaks scrolling.
- **Service worker for offline shell.** Rejected for phase 1: Deck is useless offline, and a stale cached shell after deploy is a classic failure; it also widens what runs on the origin.
- **Responsive multi-window on phones.** Rejected: windows at 375 px are unusable.

## Consequences

- No offline mode and no push notifications.
- On iOS, a home-screen app keeps its own cookie storage separate from Safari, so the user signs in (Authelia and Deck) once more inside it.
- The zoom guard can swallow a genuinely fast double tap on a button; inputs are exempt.

## Where it lives

`apps/web/src/shell/MobileShell.tsx`, `apps/web/src/lib/zoomGuard.ts`, `apps/web/src/styles/tokens.css` (z-index layers, safe areas), `apps/web/src/apps/terminal/` (key bar), `apps/web/index.html` (meta tags), `apps/web/public/manifest.webmanifest`.

## How to verify

- `apps/web/src/lib/zoomGuard.test.ts`: cancels second tap within 350 ms and 40 px; allows outside either bound; never cancels inside input/textarea/select; cancels gesture events.
- `e2e/tests/mobile.spec.ts` on iPhone-sized WebKit and Pixel-sized Chromium: single-window mode, bottom dock, app switcher, key bar visible, layout usable at 375 px.

## Changelog

- 2026-12-05: Accepted.
