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

1. Below 768 px width (`(max-width: 767px)`, `useIsMobile` in `apps/web/src/lib/hooks.ts`) the shell switches to mobile mode: the same Desktop, Dock and Window components show one full-screen window at a time (the focused one), a bottom dock and an app switcher ("Switch windows"). The saved desktop geometry is kept for wider screens.
2. Touch targets are at least 44 px. Layout uses `env(safe-area-inset-*)` and `100dvh`.
3. `touch-action: manipulation` on every element.
4. Zoom guard module: cancels a `touchend` that arrives within 350 ms **and** 40 px of the previous one, never when the target is inside an `input`, `textarea`, `select` or `contenteditable` element; a triple tap does not count as two double taps; cancels `gesturestart`, `gesturechange` and `gestureend`. Installed once by `App.tsx`.
5. HUD and overlay controls sit above any touch overlay in the z-index layers of `tokens.css`, so they stay tappable in landscape.
6. Terminal shows a key bar in mobile mode and on any `(pointer: coarse)` device: Esc, Tab, Ctrl, Alt, arrows, `|`, `~`, `/`, `-` (ADR-0008).
7. `manifest.webmanifest` with `display: "standalone"` and `display_override: ["standalone", "minimal-ui", "browser"]`, icons 192, 512 and maskable 512 (ADR-0019), all URLs versioned with `?v=1`. Meta tags `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style` (`black-translucent`), `apple-mobile-web-app-title` and `mobile-web-app-capable`, `viewport-fit=cover`, plus a 180 px apple-touch icon.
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

`apps/web/src/lib/hooks.ts` (`MOBILE_QUERY`, `useIsMobile`), `apps/web/src/shell/{Desktop,Dock,Window}.tsx` and their CSS modules (mobile mode, safe-area insets), `apps/web/src/lib/zoomGuard.ts`, `apps/web/src/styles/tokens.css` (z-index layers), `apps/web/src/styles/base.css` (`touch-action`, `100dvh`), `apps/web/src/apps/terminal/` (key bar), `apps/web/index.html` (meta tags), `apps/web/public/manifest.webmanifest`.

## How to verify

- `apps/web/src/lib/zoomGuard.test.ts`: cancels second tap within 350 ms and 40 px; allows outside either bound; triple tap; never cancels inside input/textarea/select or contenteditable; cancels gesture events.
- `e2e/tests/mobile.spec.ts` on WebKit as iPhone SE (3rd gen), 375×667, and Chromium as Pixel 7: single full-screen window, bottom dock, app switcher, 44 px dock targets, no horizontal overflow at 375 px; manifest and apple meta tags; terminal key bar with 44 px keys above the dock.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: there is no MobileShell component: mobile mode is a flag on Desktop, Dock and Window; the key bar also shows on coarse-pointer devices; manifest `display_override` includes `browser`; the iPhone E2E project is iPhone SE (3rd gen) at 375 px, so the 375 px layout is tested directly.
