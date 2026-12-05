# ADR-0020: Desktop icons from ~/Desktop

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0001 (scope: this is a feature beyond the brief's section 2.1), ADR-0006 (the file API it uses), ADR-0007 (Delete moves to the trash), ADR-0012 (shell and window manager), ADR-0014 (mobile layout), ADR-0018 (thumbnails).

## Context

The brief's desktop shell has a menu bar, dock, wallpaper and windows, but nothing on the wallpaper itself. After the first deploy the owner asked to be able to put things on the desktop. Every file operation Deck needs already exists in the file API and the Files app.

## Decision

Deviation from brief: the owner asked for a feature outside section 2.1 on 2026-12-05.

1. The wallpaper shows the entries of `<home>/Desktop` on the server as icons, sorted by name, hidden files left out, in columns from the top left. The folder is the server's, so the same icons appear in every browser.
2. Icons sit in a layer under every window (`--z-wallpaper`). There are no free positions and no saved layout.
3. Click selects, double-click or Enter opens with the same rules as Files (`openEntry`: folders in Files, images in the viewer, text in the editor, media in the player, anything else downloads). F2 renames, Delete moves to the trash.
4. Right-click on an icon: Open, Rename, Move to Trash. Right-click on the wallpaper: New Folder, New Text File, Open in Files, Refresh. If `~/Desktop` does not exist, the wallpaper menu offers "Create Desktop folder" and Refresh instead; nothing is created without that click.
5. Dropping files from the computer onto the wallpaper uploads them to `~/Desktop` through the shared upload queue (ADR-0006), with a free name when the name is taken. Dragging icons onto each other or into windows is not supported.
6. Image icons use `/api/fs/thumb` (128 px) and fall back to the type icon.
7. The list refreshes every 15 s while the page is visible, after each action, and when an upload into `~/Desktop` finishes.
8. Phones (< 768 px, ADR-0014) do not show the layer: one full-screen window leaves no wallpaper to use.

## Alternatives

- **Shortcuts stored in Deck's database** (pinned paths with free positions). Rejected: a second source of truth next to the file system, and a schema change for little gain.
- **Free icon positions saved in `localStorage`.** Rejected for now: more code, and positions would differ per browser while the files are shared.
- **Watching the folder with `inotifywait` over SSH.** Rejected: one more long-running channel on the shared connection (ADR-0003) for a 15 s refresh that is good enough.

## Consequences

- No new endpoint, permission or server code: the layer uses the file API with the same session, CSRF and audit rules as Files.
- A change made outside Deck shows up after at most 15 s.
- Many files in `~/Desktop` overflow to the right and are cut off by the window area; Files remains the tool for big folders.

## Where it lives

`apps/web/src/shell/DesktopIcons.tsx`, `apps/web/src/shell/DesktopIcons.module.css`, `apps/web/src/shell/Desktop.tsx` (mounts it), `apps/web/src/apps/files/Dialogs.tsx` (`NameDialog` `initial` value for rename).

## How to verify

- `e2e/tests/desktop.spec.ts`: an icon for a file in `~/Desktop` appears, New Folder from the wallpaper menu, double-click opens the editor, Delete moves the file to the trash; the shared fixture also fails the test on any CSP violation or off-origin request.

## Changelog

- 2026-12-05: Accepted.
