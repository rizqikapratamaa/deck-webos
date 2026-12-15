# Deck

Deck is a private desktop in the browser for administering one Linux server. It has windows, a dock, a file manager, a terminal that survives disconnects, a text editor, an image viewer, a media player, a system monitor, a read-only view of Docker containers and their logs, a cleanup app for unused Docker images and build cache, a second-screen app that shows one browser's screen on another device on the same network, and an audit log. It runs as one container, talks to the host only over SSH, and sits behind Caddy and Authelia at `https://deck.itsqika.com`. It has one user.

A terminal in Deck is a shell on the server, so security decides every trade-off. The [ADRs](docs/adr/README.md) record each decision.

## Security summary

- **Two locks.**
  - Authelia (two-factor) decides who reaches Deck at all.
  - Deck then asks for its own argon2id password.
  - Deck trusts Authelia's identity headers only from Caddy's address with a shared secret header ([ADR-0004](docs/adr/0004-auth-layers-and-proxy-trust.md)).
- **Sessions.**
  - The `__Host-` cookie is HttpOnly and SameSite=Strict, with idle and absolute timeouts.
  - Every unsafe request needs a CSRF header and an exact Origin.
  - **Sudo mode** (password again, 10 minutes) is required for terminals, chmod, permanent deletes and writes outside the safe roots ([ADR-0005](docs/adr/0005-sessions-csrf-and-sudo-mode.md)).
- **SSH only.**
  - The container has no Docker socket and no host mounts.
  - It has one pinned-host-key SSH connection, with a key restricted in `authorized_keys` ([ADR-0003](docs/adr/0003-ssh-as-the-only-host-channel.md)).
- **Files.**
  - Every path is resolved and checked against the configured roots, including symlink targets.
  - Writes are atomic, and deletes go to a trash ([ADR-0006](docs/adr/0006-file-api-and-path-safety.md)).
- **Audit log.** Every security event and file change is logged in a hash chain that detects tampering ([ADR-0010](docs/adr/0010-audit-log-hash-chain.md)).
- **Browser.**
  - A strict CSP: no third-party origins at runtime and no service worker.
  - User files are served sandboxed ([ADR-0013](docs/adr/0013-csp-and-security-headers.md)).
- **Container.** It runs read-only as uid 1001 with every capability dropped and no published ports ([ADR-0016](docs/adr/0016-deployment-and-container-hardening.md)).

Residual risks and the incident checklist are in [docs/SECURITY.md](docs/SECURITY.md).

## Quick start (development)

You need Node 22 or later and Docker. `npm run dev` starts a fake SSH host in Docker, the API in watch mode and Vite.

```sh
npm ci && npm run setup
npm run dev
```

Then open http://localhost:5173 and sign in as `qika` with the local development password `deck-dev-password`.

## Checks

```sh
npm run typecheck && npm run lint && npm test
npm run test:integration          # fake SSH host in Docker
npm run build && npm run test:e2e # Playwright: desktop, iPhone and Pixel profiles
```

Details are in [docs/TESTING.md](docs/TESTING.md).

## Docs

| Doc                                            | What it covers                                             |
| ---------------------------------------------- | ---------------------------------------------------------- |
| [docs/DEPLOY.md](docs/DEPLOY.md)               | First deploy, updates and rollback on the server           |
| [docs/AUTHELIA.md](docs/AUTHELIA.md)           | The contract between Caddy, Authelia and Deck              |
| [docs/SECURITY.md](docs/SECURITY.md)           | Threat model, controls, residual risks, incident checklist |
| [docs/RUNBOOK.md](docs/RUNBOOK.md)             | Day-to-day operations and troubleshooting                  |
| [docs/TESTING.md](docs/TESTING.md)             | Test layers and how to run them                            |
| [docs/EMBEDDED-APPS.md](docs/EMBEDDED-APPS.md) | Optional Hermes and VS Code windows: setup                 |
| [docs/LICENSES.md](docs/LICENSES.md)           | Third-party licences (generated)                           |
| [AGENTS.md](AGENTS.md)                         | Rules for contributors and coding agents                   |

The name, logo and icons are original artwork (`brand/mark.svg`, [ADR-0019](docs/adr/0019-brand-fonts-and-icons.md)). The fonts are Inter and JetBrains Mono under the SIL Open Font License, self-hosted.
