# ADR-0012: Frontend architecture and window manager

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0005 (401 to lock screen, sudo badge), ADR-0006 (Files and Editor API), ADR-0013 (no inline script, CSP), ADR-0014 (mobile shell), ADR-0019 (fonts, icons, wallpapers)

## Context

The UI is a desktop-like shell with several apps in windows. It must work by keyboard, with a screen reader for non-terminal apps, at 375 px and 1920 px, and with no inline scripts under a strict CSP.

## Decision

1. React 19, Vite, TypeScript strict, Zustand for state.
2. **Window manager** is a pure reducer (`apps/web/src/wm/reducer.ts`) wrapped by a Zustand store. Actions: open, close, focus, minimize, maximize, restore, move, resize with minimum sizes, snap to edges (halves and quarters), keyboard shortcuts, z-order, off-screen clamping. Layout is persisted in `localStorage` key `deck.wm.v1`.
3. No continuous animations. Transitions only on state changes, disabled under `prefers-reduced-motion`.
4. Shell components: Desktop, MenuBar (clock, connection LED, user menu with Lock), Dock, Window, CommandPalette (`Cmd/Ctrl+K`: open apps, "Go to" paths), LockScreen, SudoDialog (with countdown badge and drop), Dialog (focus trap), ContextMenu (also long-press on touch), MobileShell (ADR-0014).
5. **API client**: a thin typed wrapper over `fetch` that always sends `X-Deck: 1`, maps 401 to the lock screen, 403/412/429 to friendly messages, and aborts through one `AbortController` per window when it closes. Request and response types come from `packages/shared` zod schemas.
6. **Uploads** use `XMLHttpRequest` for progress, with cancel, retry and a transfers tray showing per-file status.
7. **Files app**: virtualized list with its own fixed-row windowing (no dependency), keyboard navigation (arrows, Enter, Backspace, Delete, F2, `Cmd/Ctrl+A/C/X/V`), drag and drop within and across windows, typed path bar, trash view, empty and error states, conflict dialog (replace / keep both / skip), lazy thumbnails via `IntersectionObserver`.
8. **Editor**: CodeMirror 6 with lazy-loaded language packs, find/replace, tabs, dirty indicator, `Cmd/Ctrl+S`, 412 conflict dialog (overwrite / reload / diff).
9. **Design tokens** in one `styles/tokens.css`: colors, 4 px spacing scale, radii, shadows, motion durations, z-index layers. Components use tokens, not raw values. Dark is the default; one accent color with AA contrast in both themes.
10. **Theme without inline script**: `tokens.css` defaults to dark and switches with `prefers-color-scheme`. An explicit user choice (light/dark) is applied by JS after load, accepting at most one frame of the system theme.
11. File names and all host data render as React text nodes. `dangerouslySetInnerHTML` is not used.

## Alternatives

- **Redux Toolkit.** Rejected: more boilerplate; Zustand is named in the brief and a pure reducer keeps the logic testable either way.
- **A virtualization library (react-window, TanStack Virtual).** Rejected: fixed-height rows need only a few lines; no new dependency.
- **`fetch` streams for upload progress.** Rejected: upload progress via request streams is not available in all target browsers; XHR gives `upload.onprogress` everywhere.
- **Inline theme script to avoid a flash.** Rejected: violates `script-src 'self'` (ADR-0013).

## Consequences

- WM logic is unit-testable without a DOM.
- A user who picks light on a dark system sees one dark frame on load.
- Layout stored per browser, not synced between devices.
- Own windowing only supports fixed row heights.

## Where it lives

`apps/web/src/main.tsx`, `apps/web/src/App.tsx`, `apps/web/src/wm/`, `apps/web/src/stores/`, `apps/web/src/shell/`, `apps/web/src/api/client.ts`, `apps/web/src/api/upload.ts`, `apps/web/src/apps/*/`, `apps/web/src/styles/tokens.css`, `packages/shared/src/api.ts`.

## How to verify

- `apps/web/src/wm/reducer.test.ts`: every action, snap, min size, clamping, z-order, persistence round trip.
- `apps/web/src/api/client.test.ts`: `X-Deck` header always sent; 401/403/412/429 handling; abort on window close.
- `e2e/tests/files.spec.ts`, `e2e/tests/editor.spec.ts`, `e2e/tests/shell.spec.ts`: keyboard use, command palette, window actions.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: an explicit theme choice is applied after load by JS (one frame of the system theme possible) instead of an inline pre-paint script.
