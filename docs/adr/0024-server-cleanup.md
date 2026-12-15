# ADR-0024: Cleanup app (Docker images and build cache)

## Status

Accepted

## Date

2026-12-15

## Related

ADR-0001 (scope), ADR-0002 (`docker` group is root-equivalent), ADR-0003 (only host channel, `exec(argv)`), ADR-0005 (sudo mode, CSRF), ADR-0010 (audit), ADR-0022 (CD builds Deck on the host and tags `deck-webos:rollback`), ADR-0100 (Docker CLI over SSH)

## Context

The owner asked for a way to clean up the server from a UI. They wanted an open-source tool if one existed. No open-source web UI covers Docker, logs and caches together. PruneMate covers Docker only and would need the Docker socket. Disk-usage web UIs (Glisk, WebDirStat) only show usage. On 2026-12-15 the server had used 42 of 96 GB. About 20 GB could be freed, almost all of it Docker: 11.9 GB of build cache and 8.4 GB of unused images. `/var/log` (0.8 GB), the apt cache and the journal need root. User caches came to under 0.4 GB.

## Decision

Deviation from brief: the owner asked for this feature on 2026-12-15 and chose a built-in app over a framed tool.

1. A **Cleanup** app (`cleanup` app id, dock icon, singleton; named by function, ADR-0019).
2. `GET /api/cleanup` runs `df -Pk /` and `docker system df --format <constant JSON>` over SSH. It returns the disk size, used and free space in bytes, and Docker's rows with sizes as Docker prints them.
3. `POST /api/cleanup/:target` prunes one target. `:target` is `images` or `build-cache`; anything else is a 400 before SSH. Each target runs a constant argv:
   - `images`: `docker image prune --all --force`, which removes every image that no container (running or stopped) uses.
   - `build-cache`: `docker builder prune --all --force`.
4. Pruning needs sudo mode and CSRF (ADR-0005). It is audited as `cleanup.images` or `cleanup.build-cache`, with the reclaimed total from Docker's output, or with `result: fail`. The SSH timeout is 10 minutes; if the request gives up first, Docker still finishes.
5. The UI confirms each prune and says what it costs. Unused images are pulled or built again when needed, and the next build is slower without the cache.
6. Not built: volumes (they hold data), containers, networks, the journal, `/var/log` and the apt cache (they need root), user caches (too small to matter).

## Alternatives

- **PruneMate in a frame (ADR-0023 style).** Rejected: Docker only, one more service, and it needs the Docker socket, which is root-equivalent.
- **Disk-usage web UIs (Glisk, WebDirStat).** Rejected: they show usage but do not clean anything.
- **Cleanup on a schedule.** Not asked for. A cron job on the host could do it later.

## Consequences

- About 20 GB can be freed with two clicks in sudo mode.
- `deck-webos:rollback` (ADR-0022) is an unused image between deploys, so `images` removes it. Each deploy tags it afresh from the running image before it builds, so CD's backup and rollback still work. A manual rollback to the version before the last deploy is then no longer possible.
- An image of a stopped stack whose source is gone (deleted registry tag, removed Dockerfile) cannot be recreated after `images`.
- Pruning during a deploy can remove the old image before CD needs it to roll back. The deploy log shows when one runs.

## Where it lives

- `apps/server/src/cleanup/routes.ts`, `packages/shared/src/api.ts` (`CleanupState`, `CLEANUP_TARGETS`, `CleanupResult`)
- `apps/web/src/apps/cleanup/`, `apps/web/src/apps/registry.ts`
- `e2e/fakehost/docker` (stub answers `system df` and both prunes)

## How to verify

- `apps/server/src/cleanup/parsers.test.ts`: `docker system df` rows, `df -Pk`, the reclaimed total of both prunes.
- `apps/server/test/integration/cleanup.test.ts`: the listing; a prune is 403 without sudo mode, 400 for an unknown target, 200 in sudo mode, and audited.
- `e2e/tests/csp.spec.ts`: the app opens with no CSP violation.

## Changelog

- 2026-12-15: Created.
