# ADR-0100: Docker manager over the SSH channel

## Status

Accepted for the read-only view (2026-12-06). Container actions and `compose up` stay proposed (phase 2, not built).

## Date

2026-12-05

## Related

ADR-0001 (scope), ADR-0002 (`docker` group is root-equivalent), ADR-0003 (only host channel, `exec(argv)`), ADR-0005 (sudo mode), ADR-0010 (audit), ADR-0019 (apps named by function)

## Context

The user wants to see which containers run on the server, how they are doing and what they log, without opening a terminal. Later they may want to start, stop and restart containers and run `docker compose up`. The SSH user is in the `docker` group, so the `docker` CLI on the host already works over SSH.

## Decision

Deviation from brief: the owner asked for the read-only part on 2026-12-06 and chose it over a version with actions.

1. Run the host's `docker` CLI through `exec(argv)` over the existing SSH connection (ADR-0003). **Never** mount `/var/run/docker.sock` into the container and never talk to the Docker API directly.
2. **Containers** app (`docker` app id, dock icon, singleton; named by function, ADR-0019), read-only:
   - `GET /api/docker/containers`: `docker ps -a --no-trunc` with a constant `{{json}}` format (`PS_FORMAT`): id, name, image, state, status, ports, created, Compose project label. Compose projects first, then by name.
   - `GET /api/docker/stats`: `docker stats --no-stream --no-trunc` (`STATS_FORMAT`): CPU and memory of running containers. Separate because it takes about 2 s.
   - `GET /api/docker/logs?id=&tail=`: `docker logs --timestamps --tail <tail> <id>` with stderr merged into stdout, run as `sh -c '… "$1" "$2" 2>&1' sh <tail> <id>` so both values are positional arguments. Bounded to 2 MiB and 20 s.
   - The window refreshes list and stats every 10 s while it is focused and the page is visible. Logs load on demand (Refresh button), 100, 500 or 2000 lines.
3. Every route needs an unlocked session (the global hook). None needs sudo mode: nothing changes a container.
4. Input: `id` must be a full 64-character hex id, as `docker ps --no-trunc` prints it, and `tail` one of 100, 500 or 2000; anything else is a 400 before SSH. An unknown id is refused by docker itself (404). The id cannot carry shell syntax, so matching it against a fresh listing first would only cost an extra exec.
5. Output: parsed line by line with zod (bounded field lengths); lines that do not match are skipped. Container names and log text are shown as text, never as HTML; ANSI escape sequences are removed in the browser.
6. Logs are displayed, never written to Deck's logs, cache or database. Each logs read is audited as `docker.logs` with the container id and line count.
7. `docker exec`, `docker run`, `inspect` (environment variables hold other apps' secrets) and every write operation are not built.

## Proposed later (not built)

- Write operations: `start`, `stop`, `restart`, and `docker compose up -d` in a directory from a fixed allowlist in config. Each would require sudo mode and CSRF, and be audited with the container or project name.
- Open questions: where the compose allowlist lives (env or settings table); whether `compose up` streams build output and for how long; `docker compose` v2 on the host.
- Before building: integration tests with the CLI stub for argv quoting and refusal of unknown names; ADR-0002 and `docs/SECURITY.md` updated.

## Alternatives

- **Mount `docker.sock`.** Rejected permanently: container compromise equals host root (ADR-0003).
- **Docker API over TCP with TLS.** Rejected: opens a new root-equivalent listener on the host.
- **Portainer or similar.** Rejected: a second privileged admin UI.
- **Follow logs live over a WebSocket.** Not built: a held SSH channel per open window; Refresh is enough for now.

## Consequences

- Anyone with an unlocked Deck session can read every container's logs, which may contain other apps' secrets. Sudo mode does not guard this; the audit log records it.
- Each refresh costs two SSH exec channels; polling stops while the window is unfocused or the page hidden.
- Container names are chosen by whoever runs a container (attacker-influenced); they reach the UI only as text.
- The fake host has a `docker` CLI stub (`e2e/fakehost/docker`), so CI never runs real Docker inside the test host.

## Where it lives

`apps/server/src/docker/{parsers,routes}.ts`, `packages/shared/src/api.ts` (`DockerContainer`, `DockerStat`, `DockerLogs`, `DOCKER_LOG_TAILS`), `apps/web/src/apps/docker/**`, `apps/web/src/apps/registry.ts` (`docker` entry), `apps/web/src/wm/{reducer,store}.ts`, `e2e/fakehost/docker`.

## How to verify

- `apps/server/src/docker/parsers.test.ts`: line parsing, sort order, hostile names kept as data, invalid lines skipped.
- `apps/server/test/integration/docker.test.ts` (fake host stub): list and stats; logs with stderr merged and an audit row; short ids, shell syntax, names and unlisted tails refused with 400 and nothing run on the host; unknown id 404.
- `e2e/tests/containers.spec.ts`: the window lists containers with stats, a hostile name renders as text, "Running only" filters, logs open with ANSI removed and the line count changes the output.

## Changelog

- 2026-12-05: Proposed.
- 2026-12-06: Accepted for the read-only view (list, stats, logs). Actions stay proposed.
- 2026-12-15: the Cleanup app (ADR-0024) uses the same docker CLI over SSH to prune unused images and the build cache, in sudo mode. The Containers app itself stays read-only.
