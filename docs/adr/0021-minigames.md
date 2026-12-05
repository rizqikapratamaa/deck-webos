# ADR-0021: Minigames app

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0001 (scope: a feature beyond the brief's section 2.1), ADR-0012 (app registry and window props), ADR-0013 (CSP: no eval, no inline scripts), ADR-0014 (mobile controls), ADR-0017 (no new dependencies).

## Context

After the first deploy the owner asked for minigames: snake, sudoku, a brick-breaking game and a falling-block puzzle. They must follow the same rules as the rest of Deck: same origin only, strict CSP, phone support, no new dependencies. Recreating a specific commercial game (its name, look or levels) is out; the genres are fine.

## Decision

Deviation from brief: the owner asked for a feature outside section 2.1 on 2026-12-05.

1. One app, **Games** (`games`, dock icon, singleton), with a launcher and four games: **Snake**, **Sudoku**, **Bounce** (paddle, ball and bricks) and **Blockfall** (falling blocks). Names, levels, colours and layout are Deck's own; Blockfall uses a 12 × 22 board and theme colours, not the classic look of any commercial game. `win.props.game` opens a game directly.
2. Everything runs in the browser: no server code, no network requests, no assets beyond the bundle. Canvas for the action games, DOM buttons for Sudoku.
3. Rules live in pure modules with unit tests; React components only draw and handle input.
4. A game pauses when its window loses focus or the page is hidden, and stays paused until Resume or P. Keyboard input is read only while the window is focused, and keys with Ctrl, Meta or Alt are ignored so Deck's shortcuts keep working.
5. Phones get on-screen controls (D-pad, buttons, number pad) with 44 px targets; swipes work where they make sense. Exception: Sudoku cells are about 40 px on a 375 px screen, because nine 44 px cells do not fit; the number pad below the grid is 44 px.
6. Best scores (and best Sudoku times per difficulty) stay in this browser's `localStorage` under `deck.games.v1`. They are not secrets and are not sent to the server.
7. Sudoku puzzles are generated in the browser from a random full grid and always have exactly one solution. Easy, Medium and Hard differ by the number of givens (Hard aims for 26 and may keep one or two more to stay unique). No pencil notes or hints.
8. Bounce cycles through three brick layouts, 10 % faster each round, until the three lives are gone. Blockfall uses a 7-piece bag, simple wall kicks, a landing preview and a next-piece preview.

## Alternatives

- **A game library or engine.** Rejected: a new dependency (ADR-0017) for four small games.
- **Four separate dock apps.** Rejected: four more dock icons; one launcher keeps the dock for server tools.
- **Scores on the server.** Rejected: server code, a schema change and audit noise for a single user's high scores.

## Consequences

- The games add code to the bundle but are code-split: nothing loads until Games is opened.
- Scores differ per browser and are lost when site data is cleared.
- A paused canvas keeps the old colours after a theme switch until the next redraw (`shortcut:` comment in `shared.tsx`).
- Games share the window manager, so they can be tiled next to a terminal; they stop when not focused, which is the point of a background pause but means they cannot be watched while working elsewhere.

## Where it lives

`apps/web/src/apps/games/**`, `apps/web/src/apps/registry.ts` (the `games` entry), `apps/web/src/wm/reducer.ts` and `apps/web/src/wm/store.ts` (the `games` app id).

## How to verify

- Unit tests in `apps/web/src/apps/games/*.test.ts`: game rules (movement, collisions, line clears, scoring, Sudoku validity and uniqueness).
- `e2e/tests/games.spec.ts`: Games opens from the dock, each game starts, and the shared fixture fails on any CSP violation or off-origin request. The games chunk (`GamesApp-*.js`, about 26 KB) is separate from the main bundle in `apps/web/dist/assets/`.

## Changelog

- 2026-12-05: Accepted.
