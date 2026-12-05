# ADR-0016: Deployment and container hardening

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0002 (container boundary), ADR-0003 (SSH key and `authorized_keys`), ADR-0004 (Caddy, proxy secret, `DEV_AUTH` refusal), ADR-0011 (`/data`), ADR-0017 (base image pinning)

## Context

The server builds images from source with Docker Compose. A shared Caddy on the external network `web` terminates TLS with a Cloudflare Origin certificate. Node is not on the host. The container must not be able to become root on the host.

## Decision

**Image.** `Dockerfile`, multi-stage: build web, build server, runtime on `node:22-bookworm-slim` pinned by digest `sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb`. Runtime user `1001:1001`. One Node process serves API, WebSockets and the built frontend.

**Compose (`deploy/docker-compose.yml`, service `deck-app`, stack directory `~/infra/stacks/deck/`):**

- `user: "1001:1001"`, `read_only: true`, `tmpfs: /tmp`
- `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`
- `pids_limit`, memory and CPU limits
- healthcheck on `/healthz`
- network `web` (external) only; **no published ports**
- one writable volume at `/data`
- secrets via Compose `secrets:`: `deck_ssh_key`, `deck_proxy_secret`, mounted under `/run/secrets/`
- `extra_hosts: ["host.docker.internal:host-gateway"]`
- never `privileged`, `docker.sock`, host PID or network namespace, or a bind mount of `/` or home

`deploy/docker-compose.dev.yml` runs the development stack against the fake host (ADR-0015).

**Host side.** The Deck public key goes into `~qika/.ssh/authorized_keys` with `restrict,pty,from="<docker subnet>"`. The host key fingerprint (`ssh-keygen -lf`) becomes `SSH_HOST_KEY_SHA256`.

**Caddy.** `deploy/Caddyfile.snippet` for `deck.itsqika.com`: the existing TLS lines, `forward_auth` to Authelia with `copy_headers Remote-User Remote-Email Remote-Groups`, `header_up X-Deck-Proxy-Secret`, `trusted_proxies` with Cloudflare's ranges and `client_ip_headers CF-Connecting-IP`.

**Startup refusals.** The process exits on invalid config (zod), when `DEV_AUTH` is set outside `NODE_ENV=development`, or when `COOKIE_SECURE=false` in production.

**Operations.** `/healthz` (no auth) returns only `{"ok":true}`. Graceful shutdown on SIGTERM: stop accepting, close WebSockets (tmux sessions keep running), close SSH, close SQLite. Structured JSON logs without secrets (ADR-0002).

**Deploy flow** (documented in `docs/DEPLOY.md`):

1. `git archive --format=tar HEAD | ssh personal-server 'tar -x -C ~/code/personal/deck-webos'`
2. `ssh personal-server 'cd ~/infra/stacks/deck && docker compose up -d --build'`

Rollback: deploy the previous commit with the same two steps. Base image updates: change the digest in `Dockerfile` (and the comment naming the tag), rebuild, run tests; Dependabot proposes digest bumps (ADR-0017).

## Alternatives

- **Pre-built images in a registry.** Rejected: the user builds on the server for all apps; a registry adds credentials and a third party.
- **Publish a port and skip Caddy.** Rejected: no TLS, no Authelia.
- **Distroless or Alpine runtime.** Rejected: native modules (better-sqlite3, argon2, sharp) ship glibc prebuilds; Debian slim matches them.
- **Secrets in environment variables.** Rejected: visible in `docker inspect` and process listings.

## Consequences

- The container can do nothing on the host beyond what the SSH key allows; but that is a shell as `qika`, who is in `docker` (ADR-0002).
- `read_only` means anything that writes outside `/data` and `/tmp` fails at runtime; the development and E2E stacks should run with the same flag so such writes surface before deploy.
- Digest pinning means security updates of the base image need a deliberate bump.

## Where it lives

`Dockerfile`, `deploy/docker-compose.yml`, `deploy/docker-compose.dev.yml`, `deploy/Caddyfile.snippet`, `deploy/secrets/README.md`, `.env.example`, `apps/server/src/index.ts` (shutdown), `apps/server/src/config.ts` (refusals), `apps/server/src/log.ts`, `docs/DEPLOY.md`, `docs/RUNBOOK.md`.

## How to verify

- `apps/server/src/config.test.ts`: refusals for `DEV_AUTH` and `COOKIE_SECURE=false` in production; missing `SSH_HOST_KEY_SHA256` fails.
- CI builds the image with `docker build`.
- On the running container: `docker inspect deck-app` shows `ReadonlyRootfs: true`, `User: 1001:1001`, `CapDrop: [ALL]`, no published ports; `/healthz` returns `{"ok":true}`.
- Review: `deploy/docker-compose.yml` contains every item in the Compose list above and none of the forbidden ones.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: the process also refuses to start with `COOKIE_SECURE=false` in production.
