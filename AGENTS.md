# Contributor and agent guide

Deck is a private, single-user, browser-based desktop UI for administering one Linux server over SSH. A browser terminal here is a root-equivalent shell, so security rules come first.

## The ADR rule

**Any change that makes an ADR sentence untrue must update that ADR in the same commit.**

ADRs in `docs/adr/` are the source of truth. Before editing a file, look it up in the "Which ADRs apply to which files" map in `docs/adr/README.md` and read those ADRs. Never rewrite the history of an Accepted ADR: append to its Changelog or supersede it with a new ADR.

## Stack

Node 22 (dev: 22-26), TypeScript 6 strict ESM, npm workspaces with exact pins.
Server: Fastify 5, `@fastify/websocket`, `ssh2` (pure JS), better-sqlite3, argon2, sharp, yazl, zod.
Web: React 19, Vite, Zustand, xterm.js 6, CodeMirror 6, lucide-react, `@fontsource` fonts.
Tests: Vitest (unit, integration), Playwright (E2E). Lint: ESLint + Prettier.

## Layout

```
apps/server/src/   Fastify API, WebSocket gateway, SSH/SFTP, SQLite, CLI
apps/server/test/integration/   integration tests against the fake host
apps/web/src/      React desktop UI (wm/, shell/, apps/, api/, stores/, styles/)
packages/shared/   zod schemas, API and WS types, constants
e2e/               Playwright tests and the fake-host compose stack
test-fixtures/     /proc and command-output fixtures
deploy/            compose files, Caddy snippet, secrets README
scripts/           icons, licenses, fixtures, dev runner
docs/              adr/, SECURITY, DEPLOY, AUTHELIA, RUNBOOK, TESTING, LICENSES
```

Unit tests sit next to the module as `*.test.ts`.

## Commands

```sh
npm ci && npm run setup     # install; setup rebuilds better-sqlite3, argon2, sharp only
npm run typecheck
npm test                    # unit
npm run test:integration    # needs Docker; skips with a message otherwise
npm run test:e2e            # Playwright
npm run dev                 # local stack against the fake host
npm run lint
npm run build
```

`npm run typecheck && npm test` must pass before every commit.

## Security rules

- Never log passwords, tokens, cookies, SSH keys, the proxy secret, file contents, or terminal input/output.
- Never build shell strings by concatenation. Use `shQuote` / `exec(argv)` from `apps/server/src/ssh/quote.ts`.
- Every path from a request goes through `resolvePath` (`apps/server/src/fs/paths.ts`) before any SFTP or exec call.
- No third-party origins at runtime: no CDNs, remote fonts, analytics, telemetry or remote icons.
- No new dependency without a line in ADR-0017, in the same commit. Install scripts stay disabled (`.npmrc`).
- Secrets come from files under `/run/secrets/`, never from env vars or argv.
- Host data (file names, paths, command output) is rendered as text, never as HTML.
- State-changing routes need the CSRF check; dangerous ones need sudo mode (ADR-0005). New security-relevant actions are audited (ADR-0010).
- Never commit secrets, keys, `.env` files, databases or generated test keys.
