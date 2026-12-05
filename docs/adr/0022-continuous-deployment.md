# ADR-0022: Pull-based continuous deployment

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0015 (the CI checks that gate a deploy), ADR-0016 (image, compose file and the manual deploy it automates), ADR-0011 (SQLite data that is backed up before each switch), ADR-0002 (trust boundaries: who can put code on the server).

## Context

The owner asked for CI/CD for the repositories Deck uses: `deck-webos` (public, on GitHub) and the private `homeserver-infra` (Caddy, Authelia). The brief's deploy is `git archive | ssh … tar -x` followed by `docker compose up -d --build`, run by hand.

The host user `qika` is in the `docker` group, so whatever can deploy can become root on the host. A push-based pipeline (GitHub Actions connecting over SSH) would put a key with that power into GitHub's secret store, and the public repository runs workflows on forks' pull requests. The server already has read access to GitHub (`~/.ssh/id_ed25519_github`), and `deck-webos` is public, so its check results can be read without credentials.

## Decision

1. **Pull, not push.** A cron job on the server (`*/2 * * * *`, `~/infra/cd/run.sh` from `homeserver-infra`) fetches `main` of both repositories into bare mirrors under `~/code/mirrors/`. GitHub holds no key to the server, and no inbound endpoint exists.
2. **Gate for Deck:** a commit is deployed only when its GitHub check runs `check` (workflow `ci`) and `e2e` (workflow `e2e`, now also run on every push to `main`) are both completed with `success`. Read through the public REST API, unauthenticated. Pending or failed checks mean no deploy; each state is logged once.
3. **Deck deploy steps:** unpack the commit beside the running source; copy `deploy/docker-compose.yml` into the stack; tag the running image `deck-webos:rollback`; build the new image and run `config:check` with it while the old version serves (a failure changes nothing); stop Deck; back up the `deck_deck-data` volume (without thumbnails) to `~/backups/deck/`, keeping the last 10; recreate the container (`--force-recreate`) and wait up to 120 s for its health check; the deploy counts only if the container runs the new image.
4. **Rollback:** if the new version is not healthy, restore the data backup, the previous source, compose file and image, and start the previous version. The failed commit is not retried; the next commit on `main` is.
5. **Infra deploys** (`homeserver-infra` `main`) are gated on the server itself: every changed stack is validated with the live secrets (`docker compose config`, `caddy validate`, `authelia validate-config`) before files are written. Then a compose change gets `docker compose up -d`, a Caddyfile change `caddy reload` (a Caddy restart if the container's single-file mount still shows an older Caddyfile), other config a restart. If `itsqika.com`, `auth.itsqika.com` or `deck.itsqika.com` do not answer at the origin within 60 s, the previous commit's files are restored and re-applied. Only tracked files are written; secrets, `.env`, certificates and untracked stacks are never touched.
6. The `homeserver-infra` repository runs the same validations with throwaway secrets in GitHub Actions (`validate.yml`), plus `shellcheck` for the CD scripts.
7. The manual deploy in `docs/DEPLOY.md` stays valid for when CD is paused.

## Alternatives

- **Push from GitHub Actions over SSH** with a `command=`-restricted key. Rejected: a root-equivalent credential in GitHub; port 22 must accept GitHub's runner addresses; nothing gained over polling except a minute or two.
- **Self-hosted runner on the server.** Rejected: a public repository lets fork pull requests run code on self-hosted runners; even private, the runner would execute workflow code with docker access.
- **Webhook receiver on the server.** Rejected: a new internet-facing endpoint and secret for a 2-minute saving.
- **Watchtower or registry-based image updates.** Rejected: needs a registry and image publishing, and does not gate on tests or back up data.

## Consequences

- A push to `main` goes live 10–20 minutes later, after CI and E2E; a red build never deploys.
- Each Deck deploy has a few seconds of downtime (stop, backup, start). Terminals reconnect; tmux sessions survive.
- Whoever can push to `main` on GitHub (or take over the GitHub account) can still run code on the server, because a green CI is the only gate. Branch protection and two-factor on the GitHub account matter as much as before; the difference is that no server credential sits at GitHub.
- A new required variable in `.env.example` must be added to the server's `.env` before the push, or `config:check` keeps the old version running.
- Infra deploys cannot delete files on the server; removing a stack stays a manual step.
- The unauthenticated GitHub API allows 60 requests per hour per IP; CD calls it only while a new commit waits, at most 30 times per hour.

## Where it lives

`.github/workflows/ci.yml`, `.github/workflows/e2e.yml` (push to `main`), `docs/DEPLOY.md` ("Updating"). The scripts are in the homeserver-infra repository: `cd/run.sh`, `cd/deploy-deck.sh`, `cd/deploy-infra.sh`, `cd/lib.sh`, `cd/README.md`, `.github/workflows/validate.yml`.

## How to verify

- `ssh personal-server 'tail ~/infra/logs/cd.log'` shows "waiting for CI", then "deployed <sha>" after a push; `cat ~/infra/logs/deck.deployed` matches `git rev-parse origin/main` once both checks are green.
- `shellcheck` and the validation steps in homeserver-infra's `validate.yml`.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-06: Deck is recreated, not just restarted (Compose v5 restarted the old container), and the running image is checked. Infra deploys wait up to 60 s for the sites and restart Caddy when its mounted Caddyfile is stale. Both found in the first automatic deploys.
