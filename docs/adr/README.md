# Architecture Decision Records

ADRs are the source of truth for how Deck is built and why. Code, docs and tests follow the ADRs, not the other way round.

## Rules

1. **Any change that makes an ADR sentence untrue updates that ADR in the same commit.** This covers code, configuration, dependencies, defaults, numbers, file paths and test names. A reviewer rejects a PR that leaves an ADR wrong.
2. **Never rewrite the history of an Accepted ADR.** To change an accepted decision, either:
   - append a dated line to its `Changelog` and edit the affected sentences in place (small, compatible changes: a renamed file, a tuned number), or
   - write a new ADR, set the old one to `Superseded by ADR-NNNN`, and leave its body as it was (a decision is reversed or replaced).
3. Every deviation from the original product brief is stated in the ADR's `Decision` text and as a Changelog line `YYYY-MM-DD: deviation from brief: ...`.
4. A library fact that a decision depends on cites the file or API in the installed package (for example `node_modules/ssh2/lib/client.js`), not memory.
5. A new runtime or dev dependency needs a line in [ADR-0017](0017-dependency-and-supply-chain-policy.md) in the same commit.
6. New ADRs copy [0000-template.md](0000-template.md), take the next free number (0001-0099 for built decisions, 0100+ for phase 2/3 proposals) and are added to the index and the file map below.
7. Dates are ISO `YYYY-MM-DD`. ADRs use plain, precise English and concrete numbers.

## Status values

| Status     | Meaning                                                                |
| ---------- | ---------------------------------------------------------------------- |
| Proposed   | Written down, not built. Nothing in the repo may depend on it.         |
| Accepted   | Built (or being built in the same change). The code must match it.     |
| Superseded | Replaced by a newer ADR named in the Status line. Body kept unchanged. |
| Deprecated | No longer applies and has no replacement. Body kept unchanged.         |

## Index

| No.                                                      | Title                                                | Status                                 |
| -------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------- |
| [0000](0000-template.md)                                 | Template                                             | n/a                                    |
| [0001](0001-product-scope-and-non-goals.md)              | Product scope and non-goals                          | Accepted                               |
| [0002](0002-threat-model-and-trust-boundaries.md)        | Threat model and trust boundaries                    | Accepted                               |
| [0003](0003-ssh-as-the-only-host-channel.md)             | SSH as the only host channel                         | Accepted                               |
| [0004](0004-auth-layers-and-proxy-trust.md)              | Auth layers and proxy trust                          | Accepted                               |
| [0005](0005-sessions-csrf-and-sudo-mode.md)              | Sessions, CSRF and sudo mode                         | Accepted                               |
| [0006](0006-file-api-and-path-safety.md)                 | File API and path safety                             | Accepted                               |
| [0007](0007-trash-semantics.md)                          | Trash semantics                                      | Accepted                               |
| [0008](0008-terminal-and-tmux-persistence.md)            | Terminal and tmux persistence                        | Accepted                               |
| [0009](0009-system-monitor.md)                           | System monitor                                       | Accepted                               |
| [0010](0010-audit-log-hash-chain.md)                     | Audit log hash chain                                 | Accepted                               |
| [0011](0011-storage-sqlite.md)                           | Storage (SQLite)                                     | Accepted                               |
| [0012](0012-frontend-architecture-and-window-manager.md) | Frontend architecture and window manager             | Accepted                               |
| [0013](0013-csp-and-security-headers.md)                 | CSP and security headers                             | Accepted                               |
| [0014](0014-mobile-and-pwa.md)                           | Mobile and PWA                                       | Accepted                               |
| [0015](0015-testing-strategy.md)                         | Testing strategy                                     | Accepted                               |
| [0016](0016-deployment-and-container-hardening.md)       | Deployment and container hardening                   | Accepted                               |
| [0017](0017-dependency-and-supply-chain-policy.md)       | Dependency and supply-chain policy                   | Accepted                               |
| [0018](0018-thumbnails-and-image-handling.md)            | Thumbnails and image handling                        | Accepted                               |
| [0019](0019-brand-fonts-and-icons.md)                    | Brand, fonts and icons (no third-party origins)      | Accepted                               |
| [0020](0020-desktop-icons.md)                            | Desktop icons from ~/Desktop                         | Accepted                               |
| [0021](0021-minigames.md)                                | Minigames app                                        | Accepted                               |
| [0022](0022-continuous-deployment.md)                    | Pull-based continuous deployment                     | Accepted                               |
| [0023](0023-hermes-window.md)                            | Framed apps (Hermes, VS Code)                        | Accepted                               |
| [0024](0024-server-cleanup.md)                           | Cleanup app (Docker images and build cache)          | Accepted                               |
| [0025](0025-second-screen.md)                            | Second Screen (screen sharing between Deck browsers) | Accepted                               |
| [0100](0100-docker-manager-over-ssh.md)                  | Docker manager over the SSH channel                  | Accepted (read-only); actions proposed |
| [0101](0101-systemd-status-and-journal-viewer.md)        | systemd status and journalctl viewer                 | Proposed                               |
| [0102](0102-disk-usage-tree.md)                          | Disk-usage tree                                      | Proposed                               |
| [0103](0103-tools-for-other-app.md)                      | Tools for the user's other app                       | Proposed                               |
| [0104](0104-read-only-s3-buckets-via-rclone.md)          | Read-only S3-compatible buckets via rclone           | Proposed                               |
| [0105](0105-low-disk-notifications.md)                   | Low-disk notifications                               | Proposed                               |
| [0106](0106-share-links-with-expiry.md)                  | Share links with expiry (HIGH RISK)                  | Proposed                               |
| [0107](0107-additional-users.md)                         | Additional users                                     | Proposed                               |

## Which ADRs apply to which files

Before changing a file, read the ADRs listed for it. If a file matches several globs, all listed ADRs apply. [0002](0002-threat-model-and-trust-boundaries.md) applies to every file.

| Glob                                                                                                                                                             | ADRs                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `apps/server/src/ssh/**`                                                                                                                                         | 0003, 0002                   |
| `apps/server/src/auth/**`                                                                                                                                        | 0004, 0005                   |
| `apps/server/src/http/app.ts`                                                                                                                                    | 0004, 0005, 0013             |
| `apps/server/src/http/security.ts`                                                                                                                               | 0013, 0005, 0023, 0025       |
| `apps/server/src/http/{errors,sockets}.ts`                                                                                                                       | 0005                         |
| `apps/server/src/fs/{paths,service,routes,mime,range}.ts`                                                                                                        | 0006                         |
| `apps/server/src/fs/trash.ts`                                                                                                                                    | 0007, 0006                   |
| `apps/server/src/fs/thumbs.ts`                                                                                                                                   | 0018, 0006                   |
| `apps/server/src/term/**`                                                                                                                                        | 0008, 0005                   |
| `apps/server/src/monitor/**`                                                                                                                                     | 0009                         |
| `apps/server/src/audit/**`                                                                                                                                       | 0010                         |
| `apps/server/src/db/**`                                                                                                                                          | 0011, 0010                   |
| `apps/server/src/config.ts`                                                                                                                                      | 0003, 0004, 0005, 0016, 0023 |
| `apps/server/src/cli.ts`                                                                                                                                         | 0004, 0005, 0010             |
| `apps/server/src/log.ts`                                                                                                                                         | 0002                         |
| `apps/server/src/index.ts`                                                                                                                                       | 0016                         |
| `apps/server/src/services.ts`                                                                                                                                    | 0003, 0005, 0008, 0010, 0016 |
| `apps/server/src/settings/**`                                                                                                                                    | 0011, 0012                   |
| `packages/shared/**`                                                                                                                                             | 0006, 0008, 0012             |
| `packages/shared/src/api.ts`                                                                                                                                     | 0013 (zod `jitless`)         |
| `apps/web/src/{main.tsx,App.tsx}`, `apps/web/src/{wm,shell,stores,api,lib}/**`, `apps/web/src/apps/{registry,types}.ts`                                          | 0012                         |
| `apps/web/src/shell/{Desktop,Dock,Window}*`, `apps/web/src/lib/{hooks,zoomGuard}*`                                                                               | 0014                         |
| `apps/web/src/apps/files/**`                                                                                                                                     | 0006, 0007, 0012             |
| `apps/web/src/apps/{viewer,media}/**`                                                                                                                            | 0018, 0006                   |
| `apps/web/src/apps/editor/**`                                                                                                                                    | 0006, 0012                   |
| `apps/web/src/apps/terminal/**`                                                                                                                                  | 0008, 0014                   |
| `apps/web/src/apps/monitor/**`                                                                                                                                   | 0009                         |
| `apps/web/src/apps/audit/**`                                                                                                                                     | 0010                         |
| `apps/web/src/apps/settings/**`                                                                                                                                  | 0005, 0012                   |
| `apps/web/src/styles/**`                                                                                                                                         | 0012, 0013, 0019             |
| `apps/web/index.html`, `apps/web/public/**`                                                                                                                      | 0013, 0014, 0019             |
| `brand/**`, `scripts/icons.mjs`                                                                                                                                  | 0019                         |
| `apps/web/src/shell/DesktopIcons*`, `e2e/tests/desktop.spec.ts`                                                                                                  | 0020, 0006, 0012             |
| `apps/web/src/apps/games/**`, `e2e/tests/games.spec.ts`                                                                                                          | 0021, 0012, 0013             |
| `apps/server/src/docker/**`, `apps/web/src/apps/docker/**`, `e2e/fakehost/docker`, `e2e/tests/containers.spec.ts`, `apps/server/test/integration/docker.test.ts` | 0100, 0003, 0012             |
| `apps/server/src/cleanup/**`, `apps/web/src/apps/cleanup/**`, `apps/server/test/integration/cleanup.test.ts`                                                     | 0024, 0100, 0005             |
| `apps/server/src/screen/**`, `apps/web/src/apps/screen/**`, `apps/server/test/integration/screen.test.ts`, `e2e/tests/screen.spec.ts`                            | 0025, 0005, 0013             |
| `apps/web/src/apps/frame/**`, `apps/server/test/unit/config.test.ts`, `docs/EMBEDDED-APPS.md`                                                                    | 0023, 0013                   |
| `scripts/licenses.mjs`, `package.json`, `**/package.json`, `package-lock.json`, `.npmrc`, `.nvmrc`                                                               | 0017                         |
| `scripts/fixtures.mjs`, `test-fixtures/**`                                                                                                                       | 0015, 0009                   |
| `scripts/dev.ts`                                                                                                                                                 | 0015, 0004                   |
| `**/*.test.ts`, `**/vitest*.config.ts`, `apps/server/test/**`                                                                                                    | 0015                         |
| `apps/server/test/unit/http.test.ts`                                                                                                                             | 0004, 0005, 0013             |
| `e2e/**`                                                                                                                                                         | 0015                         |
| `e2e/fixtures.ts`, `e2e/tests/csp.spec.ts`                                                                                                                       | 0013, 0019                   |
| `e2e/stack.ts`, `e2e/fakehost/**`                                                                                                                                | 0015, 0003                   |
| `e2e/tests/{auth,sudo}.spec.ts`                                                                                                                                  | 0004, 0005                   |
| `e2e/tests/{files,editor}.spec.ts`                                                                                                                               | 0006, 0012                   |
| `e2e/tests/trash.spec.ts`                                                                                                                                        | 0007                         |
| `e2e/tests/terminal.spec.ts`                                                                                                                                     | 0008                         |
| `e2e/tests/monitor.spec.ts`                                                                                                                                      | 0009                         |
| `e2e/tests/audit.spec.ts`                                                                                                                                        | 0010                         |
| `e2e/tests/shell.spec.ts`                                                                                                                                        | 0012                         |
| `e2e/tests/mobile.spec.ts`                                                                                                                                       | 0014                         |
| `e2e/tests/viewer.spec.ts`                                                                                                                                       | 0018                         |
| `Dockerfile`, `deploy/**`                                                                                                                                        | 0016                         |
| `deploy/Caddyfile.snippet`                                                                                                                                       | 0004, 0016                   |
| `deploy/docker-compose.dev.yml`                                                                                                                                  | 0015, 0016                   |
| `.env.example`                                                                                                                                                   | 0016, 0003, 0004, 0005       |
| `.github/workflows/**`                                                                                                                                           | 0015, 0017, 0022             |
| `.github/workflows/ci.yml`                                                                                                                                       | 0016 (container smoke test)  |
| `.github/dependabot.yml`                                                                                                                                         | 0017                         |
| `docs/SECURITY.md`                                                                                                                                               | 0002                         |
| `docs/AUTHELIA.md`                                                                                                                                               | 0004                         |
| `docs/DEPLOY.md`, `docs/RUNBOOK.md`                                                                                                                              | 0016, 0003, 0004             |
| `docs/TESTING.md`                                                                                                                                                | 0015                         |
| `docs/LICENSES.md`                                                                                                                                               | 0017, 0019                   |
