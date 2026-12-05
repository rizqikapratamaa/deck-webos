# Runbook

Day-to-day operations for Deck on `personal-server`. All commands run on the server in `~/infra/stacks/deck` unless a block says otherwise. First-time setup is in [DEPLOY.md](DEPLOY.md); the incident checklist is in [SECURITY.md](SECURITY.md#incident-checklist).

The CLI used below is `node apps/server/dist/cli.js <command>` inside the container. Commands:

| Command                        | Does                                                                    |
| ------------------------------ | ----------------------------------------------------------------------- |
| `user:set-password [username]` | Sets the Deck password. Reads a hidden prompt, or the first stdin line. |
| `user:show`                    | Shows the Deck user (never the hash).                                   |
| `sessions:list`                | Lists active sessions.                                                  |
| `sessions:revoke-all`          | Signs out every session.                                                |
| `audit:verify`                 | Verifies the audit hash chain.                                          |
| `config:check`                 | Validates configuration and prints the non-secret values.               |

## Health

```sh
docker compose ps
```

`deck-app` should be `healthy`. The health check calls `/healthz` inside the container every 30 s. `/healthz` answers `{"ok":true}` while the HTTP server runs, even when SSH is down: SSH state shows in the menu bar dot (green connected, amber connecting or reconnecting, red disconnected or host key mismatch).

## Logs

```sh
docker compose logs --tail 200 -f deck-app
```

Logs are JSON lines (pino), rotated by Docker at 10 MB × 5 files. They never contain passwords, tokens, cookies, keys, file contents or terminal data. Useful filters:

```sh
docker compose logs deck-app | grep -E '"level":(40|50|60)'   # warn and above
docker compose logs deck-app | grep ssh                        # SSH connection events
```

For more detail, set `LOG_LEVEL=debug` in `.env` and run `docker compose up -d`. Set it back afterwards.

Security-relevant events (logins, sudo, file changes, terminals) are in the audit log, not in container logs. Read them in the Audit Log app or export CSV from there.

## Password

Set or reset the Deck password (also the recovery path if you forgot it):

```sh
docker compose exec -it deck-app node apps/server/dist/cli.js user:set-password qika
```

Setting the password signs out every existing session. The minimum length is 12 characters. The change is audited.

## Sessions

```sh
docker compose exec deck-app node apps/server/dist/cli.js sessions:list
```

```sh
docker compose exec deck-app node apps/server/dist/cli.js sessions:revoke-all
```

Open WebSockets close within 15 s. tmux sessions on the host keep running; see [Terminals](#terminals).

Sessions also end by themselves after 15 minutes idle (`SESSION_IDLE_MINUTES`) or 12 hours in total. Authelia has its own session on top ([AUTHELIA.md](AUTHELIA.md)).

## SSH connection

Deck keeps one SSH connection to the host. When it drops, Deck reconnects with backoff (1 s doubling, at most 60 s, ±20 % jitter). Open terminals reconnect by themselves once SSH is back.

If the menu bar dot stays amber:

1. `docker compose logs --tail 50 deck-app | grep ssh` shows the reason.
2. Check `sshd` on the host: `systemctl status ssh`.
3. Check the key line in `~qika/.ssh/authorized_keys` still has the `from=` address that matches the container's source address on the `web` network ([DEPLOY.md](DEPLOY.md)). Docker can change that address if the network is recreated.

### Host key mismatch

A red dot and `hostkey-mismatch` in the logs mean the host presented a key whose fingerprint differs from `SSH_HOST_KEY_SHA256`. Deck refuses to connect and retries only every 60 s.

Treat this as a possible attack until you know why. If you changed the host key yourself (reinstall, `ssh-keygen -A`):

```sh
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

Put the `SHA256:...` value into `SSH_HOST_KEY_SHA256` in `.env`, then:

```sh
docker compose up -d
```

If you did not change it, follow the [incident checklist](SECURITY.md#incident-checklist).

## Terminals

With tmux on the host, each terminal is a tmux session named `deck-<id>` on its own socket (`-L deck`). It survives a dropped WebSocket, a browser reload and a Deck restart.

List them on the host as `qika`:

```sh
tmux -L deck ls
```

Kill one by hand:

```sh
tmux -L deck kill-session -t deck-<id>
```

The janitor runs every 5 minutes. It kills sessions that have had no attached client for longer than `TERMINAL_ORPHAN_HOURS` (default 24), then the oldest detached ones above `TERMINAL_MAX_SESSIONS`. Each kill is audited as `terminal.kill` with `by: janitor`. `TERMINAL_MAX_SESSIONS` defaults to 6.

Without tmux, terminals are plain login shells that end when their WebSocket closes. Deck shows a notice when this is the case. Install tmux to get persistence: `sudo apt install tmux`.

## Disk and thumbnail cache

Deck's own data lives in the `deck-data` volume:

- `deck.db` (SQLite, WAL mode) with users, sessions, settings and the audit log
- `thumbs/`, the image thumbnail cache, capped at `THUMB_CACHE_MB` (default 500), oldest first out

Size:

```sh
docker system df -v | grep deck-data
```

The thumbnail cache is safe to delete at any time. Thumbnails are rebuilt on demand:

```sh
docker compose exec deck-app sh -c 'rm -rf /data/thumbs/*'
```

The audit log is pruned daily to `AUDIT_RETENTION_DAYS` (default 180). Pruning writes a checkpoint, so the chain still verifies afterwards.

Trashed files go to `TRASH_DIR` on the host (default `~/.deck-trash`), not to the volume. Empty it from the Files app (needs sudo mode) or on the host.

## Audit chain

```sh
docker compose exec deck-app node apps/server/dist/cli.js audit:verify
```

Exit code 0 and `ok: true` mean the chain is intact. Anything else names the first bad row: follow the [incident checklist](SECURITY.md#incident-checklist). The Audit Log app runs the same check with **Verify chain**.

## Backups

Back up the `deck-data` volume before each update and on a schedule you like. SQLite runs in WAL mode, so copy the volume with Deck stopped to get the `-wal` and `-shm` files in a consistent state.

```sh
docker compose stop deck-app
```

```sh
docker run --rm -v deck_deck-data:/data:ro -v "$HOME/backups:/backup" alpine \
  tar -czf "/backup/deck-data-$(date +%Y%m%d-%H%M%S).tgz" -C /data --exclude=./thumbs .
```

```sh
docker compose start deck-app
```

The volume name is `<project>_deck-data`; the project name is the stack folder name (`deck`). Check with `docker volume ls | grep deck-data`.

The backup contains password hashes and session token hashes. Store it like a secret: `chmod 600`, not in a synced folder.

Restore:

```sh
docker compose stop deck-app
```

```sh
docker run --rm -v deck_deck-data:/data -v "$HOME/backups:/backup:ro" alpine \
  sh -c 'rm -rf /data/* && tar -xzf /backup/deck-data-YYYYMMDD-HHMMSS.tgz -C /data && chown -R 1001:1001 /data'
```

```sh
docker compose start deck-app
```

After a restore, run `audit:verify`. Sessions from the backup are still valid until they expire; run `sessions:revoke-all` if you restore after an incident.

## Updating

Back up first ([Backups](#backups)), then use the two deploy commands from [DEPLOY.md](DEPLOY.md#updating). Roll back with [DEPLOY.md](DEPLOY.md#rolling-back).

## Configuration changes

Edit `.env` in the stack folder, then:

```sh
docker compose run --rm deck-app node apps/server/dist/cli.js config:check
```

```sh
docker compose up -d
```

`config:check` prints every non-secret value and refuses bad ones (for example `DEV_AUTH` outside development, or a proxy secret shorter than 32 characters).

## Secret rotation

Proxy secret (shared with Caddy): follow [AUTHELIA.md](AUTHELIA.md).

SSH key:

1. Generate a new key as in [DEPLOY.md](DEPLOY.md), into `secrets/deck_ssh_key`.
2. Replace the old line in `~qika/.ssh/authorized_keys` with the new public key, keeping the `restrict,pty,from=...` options.
3. `docker compose up -d --force-recreate deck-app`.
