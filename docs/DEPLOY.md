# Deploying Deck

This guide covers the first deploy on `personal-server`, then updates and rollback. Commands marked **(server)** run on the server as `qika`; the others run on your workstation. Design: [ADR-0016](adr/0016-deployment-and-container-hardening.md).

Layout on the server:

| Path                          | Holds                                                   |
| ----------------------------- | ------------------------------------------------------- |
| `~/code/personal/deck-webos/` | the source, unpacked from `git archive` (build context) |
| `~/infra/stacks/deck/`        | `docker-compose.yml`, `.env`, `secrets/`                |

## 1. Prepare the stack folder (server)

```sh
mkdir -p ~/code/personal/deck-webos ~/infra/stacks/deck/secrets
chmod 700 ~/infra/stacks/deck/secrets
```

Copy the source once, then copy the compose file and the environment template from it:

```sh
git archive --format=tar HEAD | ssh personal-server 'tar -x -C ~/code/personal/deck-webos'
```

```sh
cp ~/code/personal/deck-webos/deploy/docker-compose.yml ~/infra/stacks/deck/docker-compose.yml
cp ~/code/personal/deck-webos/.env.example ~/infra/stacks/deck/.env
chmod 600 ~/infra/stacks/deck/.env
```

The compose file builds from `${HOME}/code/personal/deck-webos`, so the two paths above must match.

## 2. Create Deck's SSH key and restrict it (server)

Deck logs in to the host as `qika` with its own key. Create it straight into the secrets folder:

```sh
ssh-keygen -t ed25519 -N '' -C deck-app -f ~/infra/stacks/deck/secrets/deck_ssh_key
chmod 600 ~/infra/stacks/deck/secrets/deck_ssh_key
```

Find the subnet of the `web` network. The container connects from an address in it:

```sh
docker network inspect web -f '{{(index .IPAM.Config 0).Subnet}}'
```

Add the public key to `~/.ssh/authorized_keys` with these options, using that subnet (shown here as `172.18.0.0/16`):

```sh
printf 'restrict,pty,from="172.18.0.0/16" %s\n' "$(cat ~/infra/stacks/deck/secrets/deck_ssh_key.pub)" >> ~/.ssh/authorized_keys
rm ~/infra/stacks/deck/secrets/deck_ssh_key.pub
```

- `restrict` turns off port, agent and X11 forwarding.
- `pty` gives back the terminal that `restrict` takes away; the Terminal app needs it.
- `from=` only accepts the key from containers on `web`.

`sshd` must listen on an address the container can reach. `host.docker.internal` maps to the Docker host gateway. If a firewall such as `ufw` filters port 22, allow the `web` subnet to reach it:

```sh
sudo ufw allow from 172.18.0.0/16 to any port 22 proto tcp
```

**MaxSessions.** OpenSSH allows 10 channels per connection by default (`MaxSessions 10`). Deck uses one connection. These all share it:

- the SFTP subsystem
- up to `TERMINAL_MAX_SESSIONS` (6) attached terminals
- the monitor
- short commands, which run two at a time

The defaults fit. If you raise `TERMINAL_MAX_SESSIONS`, raise `MaxSessions` in `sshd_config` to match ([ADR-0003](adr/0003-ssh-as-the-only-host-channel.md)).

## 3. Pin the host key (server)

Deck refuses any host key except the one you pin; there is no trust on first use.

```sh
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

Put the `SHA256:...` part into `.env` as `SSH_HOST_KEY_SHA256`.

## 4. Create the proxy secret (server)

Caddy sends this value in `X-Deck-Proxy-Secret`. Deck accepts Authelia's identity headers only with it.

```sh
openssl rand -base64 48 | tr -d '\n' > ~/infra/stacks/deck/secrets/deck_proxy_secret
chmod 600 ~/infra/stacks/deck/secrets/deck_proxy_secret
```

Give Caddy the same value as the environment variable `DECK_PROXY_SECRET` (for example in the Caddy stack's `.env`). How to rotate it is in [AUTHELIA.md](AUTHELIA.md#rotating-the-proxy-secret).

## 5. Fill in `.env` (server)

Edit `~/infra/stacks/deck/.env`. At minimum:

| Variable                       | Value                                                                       |
| ------------------------------ | --------------------------------------------------------------------------- |
| `SSH_HOST_KEY_SHA256`          | from step 3                                                                 |
| `TRUSTED_PROXY_CIDRS`          | the `web` subnet from step 2 (Caddy's address is in it)                     |
| `ALLOWED_USERS`                | your Authelia user name (`qika`)                                            |
| `FS_ROOTS`, `SAFE_WRITE_ROOTS` | `~` by default. Add more roots comma-separated, for example `~,/srv/shared` |

Every variable is described in `.env.example`.

## 6. Wire Caddy and Authelia (infra repo)

1. Paste `deploy/Caddyfile.snippet` into the shared Caddyfile, including the global `trusted_proxies` block for Cloudflare.
2. Make sure the Caddy container has `DECK_PROXY_SECRET` set.
3. Add the Authelia access rule from [AUTHELIA.md](AUTHELIA.md).
4. Reload Caddy.

Deck has no published ports: Caddy reaches `deck-app:3000` over the `web` network.

## 7. First start (server)

```sh
cd ~/infra/stacks/deck && docker compose up -d --build
docker compose ps        # deck-app should become "healthy"
docker compose logs --tail 50 deck-app
```

If the configuration is wrong, the container exits and the log names each problem ("invalid configuration; refusing to start"). You can also check the configuration without starting the server:

```sh
docker compose run --rm deck-app node apps/server/dist/cli.js config:check
```

## 8. Set the Deck password (server)

Use at least 8 characters (longer is better), and a different password from Authelia's.

```sh
cd ~/infra/stacks/deck && docker compose exec -it deck-app node apps/server/dist/cli.js user:set-password qika
```

## 9. Smoke tests

From the server, through the container's own health check:

```sh
docker compose exec deck-app node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>r.text()).then(console.log)"
```

Expect `{"ok":true}`. From your workstation:

```sh
curl -sI https://deck.itsqika.com/ | head -5
```

Expect a redirect to Authelia, not Deck.

In a browser:

1. Open https://deck.itsqika.com, pass Authelia, and see Deck's lock screen.
2. Unlock with the Deck password. The dot in the menu bar is green: SSH is connected.
3. Open Files and Terminal. Terminal asks for sudo mode.
4. Open Audit Log and run **Verify chain**. Expect "Hash chain intact".

Hardening check (server):

```sh
C=$(docker compose ps -q deck-app)
docker exec "$C" sh -c 'id; grep CapEff /proc/self/status; touch /app/x'
```

Expect `uid=1001`, `CapEff: 0000000000000000` and "Read-only file system".

## Updating

### Automatically (normal path)

Push to `main` on GitHub. The server deploys it by itself ([ADR-0022](adr/0022-continuous-deployment.md)):

1. GitHub Actions runs `ci` (job `check`) and `e2e` on the commit.
2. A cron job on the server (`~/infra/cd/run.sh`, every 2 minutes, from the homeserver-infra repository) sees the new commit and waits until both checks succeeded.
3. It builds the new image while the old one runs, runs `config:check`, backs up the `deck-data` volume, restarts Deck and waits for the health check. If Deck does not come up healthy, it restores the backup and the previous version.

Follow it with:

```sh
ssh personal-server 'tail -f ~/infra/logs/cd.log'
```

A push usually goes live 10–20 minutes later (the e2e run is the slow part). A commit whose checks fail is never deployed. Details, pausing and retrying: `cd/README.md` in the homeserver-infra repository.

### By hand

Use this when CD is paused or GitHub is unreachable. From the repository, on the commit you want to deploy:

```sh
git archive --format=tar HEAD | ssh personal-server 'tar -x -C ~/code/personal/deck-webos'
```

```sh
ssh personal-server 'cd ~/infra/stacks/deck && docker compose up -d --build'
```

`tar -x` overwrites changed files but does not delete files removed from the repository. They are harmless (`.dockerignore` and the build only use known paths). To clean them, empty the folder first: `rm -rf ~/code/personal/deck-webos/*`.

During the restart, open terminals disconnect and reconnect by themselves; their tmux sessions keep running on the host. The SQLite data, including sessions and the audit log, lives in the `deck-data` volume and survives.

CD copies `deploy/docker-compose.yml` into the stack on every deploy. If `.env.example` gains a variable, add it to the stack's `.env` before pushing: otherwise `config:check` fails and CD keeps the old version. After a manual deploy, copy the compose file yourself.

## Rolling back

Deploy the previous good commit with the same two commands:

```sh
git archive --format=tar <good-commit> | ssh personal-server 'tar -x -C ~/code/personal/deck-webos'
```

```sh
ssh personal-server 'cd ~/infra/stacks/deck && docker compose up -d --build'
```

The database schema version is stored in SQLite (`user_version`, [ADR-0011](adr/0011-storage-sqlite.md)). If the commit you roll back past added a migration, restore the backup of the `deck-data` volume taken before the update ([RUNBOOK.md](RUNBOOK.md#backups)).

## Kill switch

```sh
ssh personal-server 'cd ~/infra/stacks/deck && docker compose stop'
```

The full incident checklist is in [SECURITY.md](SECURITY.md#incident-checklist).
