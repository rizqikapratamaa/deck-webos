# Testing

Deck has three test layers plus a container smoke test ([ADR-0015](adr/0015-testing-strategy.md)). Run everything from the repository root after `npm ci`.

| Layer       | Command                            | Needs                   | Covers                                                                                  |
| ----------- | ---------------------------------- | ----------------------- | --------------------------------------------------------------------------------------- |
| Unit        | `npm test`                         | Node 22                 | Pure logic in `packages/shared`, `apps/server`, `apps/web`                              |
| Integration | `npm run test:integration`         | Docker                  | The real server against a fake SSH host: auth, proxy headers, files, terminals, monitor |
| E2E         | `npm run test:e2e`                 | Docker, build, browsers | The built app in Chromium and WebKit, desktop and mobile                                |
| Smoke       | see [below](#container-smoke-test) | Docker                  | The production image: health, uid 1001, no capabilities, read-only root                 |

Static checks:

```sh
npm run typecheck && npm run lint
```

```sh
npm run licenses:check && npm run audit:prod
```

## Unit tests

```sh
npm test
```

Vitest runs three projects (`packages/shared`, `apps/server`, `apps/web`). Test files sit next to the code as `*.test.ts`. They need no network, no Docker and no SSH. Run one project with `npx vitest run --project apps/server`, or one file with `npx vitest run apps/server/src/fs/paths.test.ts`.

## Integration tests

```sh
npm run test:integration
```

The global setup generates throwaway SSH keys with ssh2 into `.deck-test/keys/` (git-ignored), then starts the fake host from `e2e/docker-compose.yml`. The fake host is an Alpine container with OpenSSH, tmux and sample files, listening on `127.0.0.1:2222` (`DECK_FAKEHOST_PORT` changes it). Its `authorized_keys` line uses the production options `restrict,pty`. The tests start the Deck server in-process against it with host key pinning on.

Without Docker, or with `DECK_SKIP_DOCKER=1`, the suite prints a warning and skips. CI always has Docker, so a skip there would be visible.

The keys are generated on first run and reused. Delete `.deck-test/` to get new ones.

## End-to-end tests

Once per machine, install the browsers:

```sh
npx playwright install --with-deps chromium webkit
```

Then:

```sh
npm run build && npm run test:e2e
```

The global setup refuses to run without a build. It starts the fake host, sets the test password with the CLI, and starts the built server on `http://127.0.0.1:4173` with `DEV_AUTH` (`NODE_ENV=development`). Teardown stops the server and the fake host.

| Variable          | Effect                                      |
| ----------------- | ------------------------------------------- |
| `DECK_E2E_PORT`   | Port for the Deck server (default 4173)     |
| `DECK_KEEP_STACK` | Leave the fake host running after the suite |
| `CI`              | One retry per test                          |

Projects:

| Project            | Device                         | Runs                             |
| ------------------ | ------------------------------ | -------------------------------- |
| `desktop-chromium` | Desktop Chrome                 | Every test not tagged `@mobile`  |
| `iphone-webkit`    | iPhone SE (3rd gen), 375 × 667 | Tests tagged `@mobile` or `@all` |
| `pixel-chromium`   | Pixel 7                        | Tests tagged `@mobile` or `@all` |

Run one project or file:

```sh
npx playwright test --config e2e/playwright.config.ts --project iphone-webkit
```

```sh
npx playwright test --config e2e/playwright.config.ts e2e/tests/files.spec.ts
```

Locally the reporter is a plain list. In CI an HTML report goes to `playwright-report/` and is uploaded as an artifact when the run fails. Traces and screenshots of failed tests are kept in `test-results/`.

### Rules for E2E tests

- Import `test` and `expect` from `e2e/fixtures.ts`, never from `@playwright/test`. The fixture fails the test on any CSP violation and on any request to another origin.
- Each test logs in on its own. Sudo mode rotates the session token, so a shared login state would go stale.
- Use absolute paths under `HOME` (`/home/deck`) from `e2e/env.ts`. The API rejects `~`.
- Open apps with `openApp(page, dockName, appId)` and enter sudo mode with `confirmSudo(page)`.
- Use the API (`request` with `apiHeaders()`) for setup, and the UI for the behaviour under test.
- Tests share one fake host. Give files unique names (for example with `Date.now()`).
- xterm draws to a canvas. Check terminal output through the terminal's find bar, not through page text.

## Development server

```sh
npm run dev
```

This starts the fake host, the server with `DEV_AUTH` on port 3000, and Vite on http://localhost:5173. Sign in as `qika` with the password `deck-dev-password`. Data lives in `.deck-dev/` (git-ignored). `DECK_KEEP_STACK=1` leaves the fake host running when you stop.

`DEV_AUTH` replaces Authelia with a fixed user. The server refuses it unless `NODE_ENV=development`.

## Container smoke test

Builds the production image and runs it with the production hardening against the fake host. CI runs the same steps.

```sh
export DECK_FAKEHOST_FP="$(npx tsx e2e/print-fingerprint.ts)"
```

```sh
docker compose -f deploy/docker-compose.dev.yml up -d --build --wait
```

```sh
curl -fsS http://127.0.0.1:8080/healthz
```

```sh
C="$(docker compose -f deploy/docker-compose.dev.yml ps -q deck-app)"
docker exec "$C" sh -c 'id -u; grep CapEff /proc/self/status; touch /app/probe'
```

Expect `{"ok":true}`, `1001`, `CapEff: 0000000000000000` and "Read-only file system".

To use the app in a browser at http://localhost:8080, set a password first:

```sh
docker compose -f deploy/docker-compose.dev.yml exec -it deck-app node apps/server/dist/cli.js user:set-password qika
```

Stop with `docker compose -f deploy/docker-compose.dev.yml down`.

## Test data

- Sample images in `test-fixtures/images/` are generated by `npm run fixtures` (no third-party assets) and committed.
- Monitor parser inputs are in `test-fixtures/monitor/`.
- SSH keys, databases and `.env` files are never committed. Tests generate what they need.
