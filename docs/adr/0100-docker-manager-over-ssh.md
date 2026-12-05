# ADR-0100: Docker manager over the SSH channel

## Status

Proposed (phase 2, not built)

## Date

2026-12-05

## Related

ADR-0001 (non-goal in phase 1), ADR-0002 (`docker` group is root-equivalent), ADR-0003 (only host channel, `exec(argv)`), ADR-0005 (sudo mode), ADR-0010 (audit)

## Context

The user wants to list containers, start/stop/restart them, read logs and run `docker compose up` from Deck. The SSH user is in the `docker` group, so the `docker` CLI on the host already works over SSH.

## Proposed decision

1. Run the host's `docker` CLI through `exec(argv)` over the existing SSH connection (ADR-0003). **Never** mount `/var/run/docker.sock` into the container and never talk to the Docker API directly.
2. Read operations: `docker ps -a --format '{{json .}}'`, `docker inspect`, `docker logs --tail N` (and `--follow` streamed over a WebSocket while the window is open). Session required.
3. Write operations: `start`, `stop`, `restart`, and `docker compose up -d` in a directory from a fixed allowlist in config. Each requires sudo mode, CSRF and is audited with the container or project name.
4. Container names and ids come from Deck's own listing; user input is matched against that list before it reaches argv.
5. Logs are displayed, never written to Deck's logs or audit.

## Alternatives

- **Mount `docker.sock`.** Rejected permanently: container compromise equals host root (ADR-0003).
- **Docker API over TCP with TLS.** Rejected: opens a new root-equivalent listener on the host.
- **Portainer or similar.** Rejected: a second privileged admin UI.

## Security considerations

- Every Docker write is root-equivalent. Sudo mode, audit and allowlisted compose directories are the minimum.
- `docker logs` output can contain secrets of other apps; it must not be persisted, cached or logged.
- `docker exec` and `docker run` are out of scope: they would be a second terminal with fewer controls.
- Container names are attacker-influenced (another compose project could name a container oddly); quoting through `shQuote` is mandatory.
- Long-running `compose up --build` holds an SSH channel; counts against `MaxSessions` (ADR-0003).

## Open questions

- Which compose project directories go on the allowlist, and is it configured by env or the settings table?
- Should `compose up` stream build output, and how long may it run?
- Is `docker compose` v2 guaranteed on the host?

## Before acceptance

- Allowlist format and location decided and documented.
- Integration tests on a fake host with a Docker CLI stub covering argv quoting and refusal of unknown names.
- ADR-0002 and `docs/SECURITY.md` updated with the new controls and residual risks.
- ADR-0001 updated to move the feature into scope.

## Changelog

- 2026-12-05: Proposed.
