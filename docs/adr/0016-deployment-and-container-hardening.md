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

**Image.** `Dockerfile`, multi-stage on `node:22-bookworm-slim` pinned by digest `sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb`: `build` (toolchain, `npm ci`, rebuild of the three native modules, build of shared, server and web), `prod-deps` (`npm ci --omit=dev` for `@deck/server` and `@deck/shared` only, native rebuild), `runtime`. The runtime image holds only the server's production dependencies plus the built `shared`, `server` and `web` output, owned by root; npm, npx and corepack are deleted from it. `/data` is owned by 1001 with mode 0700. `NODE_OPTIONS=--disable-proto=delete`. An image `HEALTHCHECK` calls `/healthz`. Runtime user `1001:1001`. One Node process serves API, WebSockets and the built frontend.

**Compose (`deploy/docker-compose.yml`, service `deck-app`, stack directory `~/infra/stacks/deck/`):**

- `user: "1001:1001"`, `read_only: true`, `tmpfs: /tmp` (64 MiB, `noexec,nosuid,nodev`)
- `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`
- `pids_limit: 256`, `mem_limit: 768m`, `cpus: 2`, `nofile` 4096
- healthcheck on `/healthz`
- `NODE_ENV: production` and `COOKIE_SECURE: 'true'` set in the Compose file, the rest from `.env` (`.env.example`)
- `restart: unless-stopped`, `stop_grace_period: 15s`, `json-file` logs capped at 5 × 10 MB
- network `web` (external) only; **no published ports**
- one writable volume at `/data`
- secrets via Compose `secrets:`: `deck_ssh_key`, `deck_proxy_secret`, mounted under `/run/secrets/`
- `extra_hosts: ["host.docker.internal:host-gateway"]`
- never `privileged`, `docker.sock`, host PID or network namespace, or a bind mount of `/` or home

`deploy/docker-compose.dev.yml` runs the built image against the fake host (ADR-0015) with the same hardening flags, `NODE_ENV=development` and `DEV_AUTH`, published only on `127.0.0.1:8080`. CI uses it for the container smoke test.

**Host side.** The Deck public key goes into `~qika/.ssh/authorized_keys` with `restrict,pty,from="<docker subnet>"`. The host key fingerprint (`ssh-keygen -lf`) becomes `SSH_HOST_KEY_SHA256`.

**Caddy.** `deploy/Caddyfile.snippet` for `deck.itsqika.com`: the existing TLS lines; `request_body max_size 21GB`; `request_header -Remote-User`, `-Remote-Groups`, `-Remote-Email` and `-Remote-Name` before `forward_auth`, so identity headers only come from Authelia's answer; `forward_auth authelia:9091` with `copy_headers Remote-User Remote-Groups Remote-Email Remote-Name`; `reverse_proxy deck-app:3000` that first removes any client `X-Deck-Proxy-Secret` and then sets it from `{$DECK_PROXY_SECRET}`, sets `X-Forwarded-For {client_ip}`, and disables buffering and read/write timeouts for WebSockets and long transfers. A commented global options block sets `trusted_proxies` to Cloudflare's ranges and `client_ip_headers CF-Connecting-IP`.

**Startup refusals.** The process exits (and records `config.invalid` in the audit log, best effort) on invalid config (zod), when `DEV_AUTH` is set outside `NODE_ENV=development`, when the SSH key or proxy secret file cannot be read or the secret is shorter than 32 characters, and in production when `COOKIE_SECURE=false`, `ORIGIN` is not `https`, or `TRUSTED_PROXY_CIDRS` or `ALLOWED_USERS` is empty.

**Operations.** `/healthz` (no auth) returns only `{"ok":true}`. Graceful shutdown on SIGTERM or SIGINT, forced exit after 10 s: stop background jobs, close WebSockets with 1001 (tmux sessions keep running), close the HTTP server, close SSH, close SQLite. Structured JSON logs without secrets (ADR-0002).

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
- `read_only` means anything that writes outside `/data` and `/tmp` fails at runtime. `deploy/docker-compose.dev.yml` runs with the same flag and the CI smoke test exercises it; the E2E suite runs the server directly on the host's Node, so it does not.
- Digest pinning means security updates of the base image need a deliberate bump.

## Where it lives

`Dockerfile`, `deploy/docker-compose.yml`, `deploy/docker-compose.dev.yml`, `deploy/Caddyfile.snippet`, `deploy/secrets/README.md`, `.env.example`, `apps/server/src/index.ts` (shutdown), `apps/server/src/config.ts` (refusals), `apps/server/src/log.ts`, `docs/DEPLOY.md`, `docs/RUNBOOK.md`.

## How to verify

- Review `loadConfig` and `loadSecrets` in `apps/server/src/config.ts` for the refusals above. There is no `config.test.ts` yet.
- CI builds the image with `docker build` and runs the container smoke test: `/healthz` returns `{"ok":true}`, `id -u` is 1001, `CapEff` is 0, and writing to `/app` fails.
- On the running container: `docker inspect deck-app` shows `ReadonlyRootfs: true`, `User: 1001:1001`, `CapDrop: [ALL]`, no published ports; `/healthz` returns `{"ok":true}`.
- Review: `deploy/docker-compose.yml` contains every item in the Compose list above and none of the forbidden ones.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: the process also refuses to start with `COOKIE_SECURE=false` in production.
- 2026-12-05: deviation from brief: the runtime image contains only the server's production dependencies, and npm, npx and corepack are removed from it.
- 2026-12-05: the Caddy snippet strips client `Remote-User`, `Remote-Groups`, `Remote-Email` and `Remote-Name` with `request_header` before `forward_auth`, and copies `Remote-Name` too.
- 2026-12-05: Compose limits, the dev Compose file, all startup refusals and the shutdown order documented; "How to verify" names the CI smoke test (no `config.test.ts`).
- 2026-12-05: `deploy/Caddyfile.snippet` no longer has `header_up -X-Deck-Proxy-Secret`. Caddy applies header deletions after sets, so that line removed the real secret and Deck answered 403 `bad-secret` to every request; the plain `header_up` set already replaces a client-sent copy.
- 2026-12-05: the Deck site block wraps `request_header`, `forward_auth` and `reverse_proxy` in `route { }`. Caddy's default directive order ran `request_header -Remote-*` after `forward_auth`, deleting Authelia's identity (403 `no-user`).
- 2026-12-05: deploys are automatic and pull-based (ADR-0022); the manual `git archive` deploy remains for when CD is paused, and CD copies `deploy/docker-compose.yml` into the stack on each deploy.
