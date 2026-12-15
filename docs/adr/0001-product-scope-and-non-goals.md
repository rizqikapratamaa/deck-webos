# ADR-0001: Product scope and non-goals

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0002 (why security wins over features), ADR-0003 (how every feature reaches the host), ADR-0100 to ADR-0107 (deferred features)

## Context

Deck is a private, browser-based desktop UI for administering one Linux server at `https://deck.itsqika.com`. It has exactly one user. The host account it acts as (`qika`, uid/gid 1001:1001) is in the `docker` group, so anything Deck can do is close to root on the host. Every feature therefore widens a very sensitive attack surface, and scope must be fixed in writing.

## Decision

Phase 1 builds exactly the features of brief §2.1 (items 1–11), plus the additions the owner asked for after the first deploy (items 12–17), and nothing else:

1. Desktop shell: menu bar (clock, connection LED, user menu with Lock), dock, wallpaper, windows (drag, resize, minimize, maximize, z-order, focus), layout persisted in `localStorage`, command palette (`Cmd/Ctrl+K`), light/dark/system theme, reduced motion, accessible windows and dialogs (ADR-0012).
2. Files app: browse, list and icon views, sort, multi-select, upload, download, rename, move/copy, new folder/file, delete to trash, restore, empty trash, folder download as zip, properties, bounded name search, chmod, open by type (ADR-0006, ADR-0007).
3. Image Viewer and Media Player using formats the browser renders natively; no transcoding, no HEIC/HEIF/RAW conversion (ADR-0018).
4. Text Editor: CodeMirror 6, 2 MiB limit, conflict detection (ADR-0006).
5. Terminal with tmux persistence and a mobile key bar (ADR-0008).
6. System Monitor (ADR-0009).
7. Audit Log app with CSV export and chain verification (ADR-0010).
8. Settings app: theme, wallpaper (3 CSS-generated), font size, idle-lock display, session and sudo expiry info, "Lock now".
9. Lock and session model with visible expiry and sudo badge (ADR-0004, ADR-0005). "Lock" logs out: it revokes the Deck session (ADR-0005).
10. Mobile layout below 768 px and an installable PWA without a service worker (ADR-0014).
11. Operations: `/healthz` returning only `{"ok":true}`, graceful shutdown, structured logs, CLI (ADR-0004, ADR-0016).
12. Desktop icons for `~/Desktop` on the wallpaper (ADR-0020).
13. Games app: Snake, Sudoku, Bounce and Blockfall (ADR-0021).
14. Framed apps. Each is in a frame only when its URL is set (ADR-0023):
    - the owner's Hermes Agent Webapp (`HERMES_URL`);
    - VS Code serve-web (`VSCODE_URL`);
15. Containers app: read-only list, stats and logs of Docker containers over SSH (ADR-0100).
16. Cleanup app: disk use, and pruning unused Docker images and the build cache in sudo mode (ADR-0024).
17. Second Screen app: one Deck browser shares a screen and others on the same network watch it, peer to peer (ADR-0025).

Non-goals for phase 1 (each needs a new ADR before any code exists):

- More than one user. The `users` table holds one row (ADR-0107).
- Docker actions (start, stop, restart, compose), systemd/journal viewing, disk-usage tree, tools for other apps, S3 buckets, low-disk notifications, share links (ADR-0100 to ADR-0106).
- Any access path to the host other than the single SSH connection (ADR-0003).
- Service worker, offline mode, push notifications.
- Media transcoding, image format conversion, thumbnails for video.
- Any request to a third-party origin at runtime (ADR-0019). The optional framed apps (ADR-0023) load the owner's own origins, not a third party's.
- Optional 5 s monitor interval on mobile data (brief §4.5 marks it optional; not built).

When a feature conflicts with a security rule, the security rule wins and the trade-off is recorded in the relevant ADR.

## Alternatives

- **Build phase 2 items now behind feature flags.** Rejected: dead code is still attack surface, and the brief forbids abstractions "for later".
- **Multi-user from day one.** Rejected: every user would act as the same host account, so per-user permissions would be cosmetic (ADR-0107).
- **Lock as a client-side overlay that keeps the session.** Rejected: an overlay protects nothing if the cookie is still valid; revoking the session is the only lock that holds.

## Consequences

- The feature list is small enough to test end to end (ADR-0015).
- Some convenience is missing on purpose: no offline use, no previews for HEIC/RAW, no sharing.
- "Lock" ends the session, so unlocking means signing in again (Deck password). Terminal tmux sessions survive the lock (ADR-0008).

## Where it lives

Whole repo. Entry points: `apps/server/src/index.ts`, `apps/server/src/services.ts`, `apps/web/src/App.tsx`, `apps/web/src/apps/registry.ts` and `apps/web/src/apps/*/`.

## How to verify

- `npm run test:e2e` (`e2e/tests/*.spec.ts`) covers the shell and Settings (`shell.spec.ts`), Files, Image Viewer, Text Editor, Terminal, System Monitor, Audit Log, trash, sudo gates, lock screen and the mobile layout. The Media Player has no E2E spec; the Range streaming it relies on is covered by `apps/server/test/integration/fs.test.ts`.
- Review: no route, app or dependency exists for a non-goal listed above.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: "Lock" is implemented as logout (session revoked) rather than a screen over a live session.
- 2026-12-05: deviation from brief: `chmod` (optional in brief §4.3) is included in phase 1, behind sudo mode.
- 2026-12-05: deviation from brief: the optional slower monitor interval on mobile data is not built.
- 2026-12-05: "How to verify" now lists the E2E specs that exist; entry points updated to the committed files.
- 2026-12-05: deviation from brief, at the owner's request after the first deploy: desktop icons for `~/Desktop` (ADR-0020) and a Games app (ADR-0021).
- 2026-12-06: deviation from brief, at the owner's request: Hermes window (ADR-0023), item 14.
- 2026-12-09: deviation from brief, at the owner's request: VS Code and OpenCode windows join item 14 (ADR-0023).
- 2026-12-06: deviation from brief, at the owner's request: read-only Containers app (ADR-0100), item 15; Docker actions stay out of scope.
- 2026-12-09: OpenCode's window removed from item 14 at the owner's request (ADR-0023).
- 2026-12-15: deviation from brief, at the owner's request: Cleanup app (ADR-0024), item 16.
- 2026-12-15: deviation from brief, at the owner's request: Second Screen app (ADR-0025), item 17. The count of later additions now reads items 12–17.
