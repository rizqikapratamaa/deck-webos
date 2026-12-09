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
2. **Window manager** is a pure reducer (`apps/web/src/wm/reducer.ts`) wrapped by a Zustand store. Actions: open, close, focus, minimize, maximize, restore, move, resize with minimum sizes, snap to edges (halves and quarters), viewport changes, focus cycling, title and props updates; plus keyboard shortcuts, z-order and off-screen clamping. Layout is persisted in `localStorage` key `deck.wm.v1` (debounced 300 ms); Settings can forget it.
3. **Close guards** (`apps/web/src/wm/store.ts`): an app registers `wm.setCloseGuard(id, guard)`; the shell's close buttons call `wm.requestClose(id)`, which keeps the window open when the guard returns `false` (the app then asks and calls `wm.close`). The editor uses it for unsaved changes.
4. No continuous animations. Transitions only on state changes, disabled under `prefers-reduced-motion`.
5. Shell components (`apps/web/src/shell/`): Desktop, MenuBar (clock, connection LED, sudo countdown badge that drops sudo on click, session warning, user menu with Lock), Dock, Window, CommandPalette (`Cmd/Ctrl+K`: apps, open windows, "Lock now"; a typed path starting with `/` or `~` opens Files there), LockScreen, SudoDialog (password prompt), Dialog (focus trap), ContextMenu (also long-press on touch), Toasts, TransfersTray, ErrorBoundary. Below 768 px the same Desktop, Dock and Window run in mobile mode (`useIsMobile`, ADR-0014). Apps are registered in `apps/web/src/apps/registry.ts` and code-split with `React.lazy`.
6. **API client**: a thin typed wrapper over `fetch` that always sends `X-Deck: 1`, maps 401 to the lock screen, opens the sudo prompt on `sudo_required` and retries once, maps 403/412/429 and other errors to friendly messages, and aborts through one `AbortController` per window (created by `Window`, passed to the app as `signal`) when it closes. Request and response types come from `packages/shared` zod schemas.
7. **Uploads** use `XMLHttpRequest` for progress, with cancel, retry and a transfers tray showing per-file status.
8. **Files app**: virtualized list with its own fixed-row windowing (no dependency), keyboard navigation (arrows, Enter, Backspace, Delete, F2, `Cmd/Ctrl+A/C/X/V`), drag and drop within and across windows, typed path bar, trash view, empty and error states, conflict dialog (replace / keep both / skip), lazy thumbnails via `IntersectionObserver`.
9. **Editor**: CodeMirror 6 with lazy-loaded language packs, find/replace, tabs, dirty indicator, `Cmd/Ctrl+S`, 412 conflict dialog (overwrite / reload / compare as a line diff). Unsaved changes trigger the close guard and a `beforeunload` warning.
10. **Design tokens** in one `styles/tokens.css`: colors, 4 px spacing scale, radii, shadows, motion durations, z-index layers. Components use tokens, not raw values. Dark is the default; one accent color with AA contrast in both themes.
11. **Theme without inline script**: `tokens.css` defaults to dark and switches with `prefers-color-scheme`. An explicit user choice (light/dark) is a server-side setting (`PUT /api/settings`, ADR-0011), applied by JS as `data-theme` on `<html>` once `/api/auth/state` has loaded, accepting a brief flash of the system theme.
12. File names and all host data render as React text nodes. `dangerouslySetInnerHTML` is not used.

## Alternatives

- **Redux Toolkit.** Rejected: more boilerplate; Zustand is named in the brief and a pure reducer keeps the logic testable either way.
- **A virtualization library (react-window, TanStack Virtual).** Rejected: fixed-height rows need only a few lines; no new dependency.
- **`fetch` streams for upload progress.** Rejected: upload progress via request streams is not available in all target browsers; XHR gives `upload.onprogress` everywhere.
- **Inline theme script to avoid a flash.** Rejected: violates `script-src 'self'` (ADR-0013).

## Consequences

- WM logic is unit-testable without a DOM.
- A user who picks light on a dark system sees the dark theme until `/api/auth/state` answers on load.
- Layout stored per browser, not synced between devices.
- Own windowing only supports fixed row heights.

## Where it lives

`apps/web/src/main.tsx`, `apps/web/src/App.tsx`, `apps/web/src/wm/` (`reducer.ts`, `store.ts`), `apps/web/src/stores/`, `apps/web/src/shell/`, `apps/web/src/api/client.ts`, `apps/web/src/api/upload.ts`, `apps/web/src/apps/registry.ts`, `apps/web/src/apps/*/`, `apps/web/src/lib/`, `apps/web/src/styles/tokens.css`, `packages/shared/src/api.ts`.

## How to verify

- `apps/web/src/wm/reducer.test.ts`: open, singleton focus, close, focus, maximize/restore, snap halves and quarters, off-screen clamping, min sizes, viewport changes, focus cycling, persistence round trip.
- `apps/web/src/apps/{files,editor,viewer,monitor,audit,terminal}/*.test.ts` and `apps/web/src/lib/format.test.ts`: app logic. There is no `api/client.test.ts`; the client's behavior is exercised by the E2E suite.
- `e2e/tests/shell.spec.ts` (window actions, dock auto-hide while a window is maximized, drag and snap, keyboard move, layout restore, command palette, menu bar lock, settings), `e2e/tests/files.spec.ts`, `e2e/tests/editor.spec.ts` (save with `Ctrl+S`, conflict).

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: an explicit theme choice is applied after load by JS (one frame of the system theme possible) instead of an inline pre-paint script.
- 2026-12-05: window close guard API `wm.setCloseGuard(id, guard)` / `wm.requestClose(id)` added to `apps/web/src/wm/store.ts` (used by the editor for unsaved changes).
- 2026-12-05: there is no separate MobileShell component (mobile mode is a flag on Desktop, Dock and Window); the sudo badge lives in the menu bar; the theme is a server-side setting; "How to verify" names the tests that exist (no `api/client.test.ts`).
- 2026-12-09: on desktop, while a window is maximized and not minimized, the dock auto-hides. The window then reaches the bottom edge. The dock slides back when the pointer reaches a 6 px strip at the bottom edge, and stays while the pointer is on it or focus is inside it (owner's request).
- 2026-12-09: on desktop the window area reaches the bottom edge. Windows pass behind the dock, which is translucent (owner's request).
