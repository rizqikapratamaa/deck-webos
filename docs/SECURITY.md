# Security

Deck is a browser desktop for one Linux server. Its SSH user is in the `sudo` and `docker` groups, so a working Deck session is close to root on the host. This page is the short version of [ADR-0002](adr/0002-threat-model-and-trust-boundaries.md) and the ADRs it links to.

## Threat model

**Assets**

- The SSH private key Deck uses to reach the host (in process memory, mounted at `/run/secrets/deck_ssh_key`).
- An unlocked Deck session: files, terminals, monitor.
- The files on the host, the Deck password hash, and the audit log.

**Attackers**

1. Anyone on the internet who finds `deck.itsqika.com`.
2. Another website open in the same browser (CSRF, cross-site WebSocket hijacking, clickjacking).
3. A malicious file on the server opened in Deck (HTML/SVG script, image decoder bugs, terminal escape sequences).
4. Someone on the Docker host network or another container on `web` (forged identity headers).
5. A compromised npm dependency.
6. Someone holding the unlocked device for a moment (stolen session).

**Trust boundaries**

| Boundary                      | Who is trusted to say what                                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| Internet → Cloudflare → Caddy | Cloudflare terminates TLS once; Caddy terminates it again with the origin certificate.                    |
| Caddy + Authelia → Deck       | Identity headers only from `TRUSTED_PROXY_CIDRS` and with the shared secret.                              |
| Browser → Deck API            | Deck session cookie plus CSRF header and exact Origin; sudo mode for dangerous actions.                   |
| Deck container → host         | One SSH connection, host key pinned, key restricted in `authorized_keys`.                                 |
| Host files → browser          | User files are served with a sandbox CSP, `nosniff` and download disposition unless the type is verified. |

## Controls

| Area          | Control                                                                                                                                                                              | ADR                                                                                                | Evidence                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Proxy trust   | Identity headers accepted only from trusted CIDRs with the secret (constant-time compare); stripped from every request; user must be in `ALLOWED_USERS`                              | [0004](adr/0004-auth-layers-and-proxy-trust.md)                                                    | `proxy.test.ts`, `http.test.ts`                                                    |
| Deck password | argon2id (64 MiB, t=3, p=1), at least 8 characters; same answer time for unknown users; login backoff per IP and per user (3 free tries, then 1 s doubling to 15 min)                | [0004](adr/0004-auth-layers-and-proxy-trust.md)                                                    | `http.test.ts`, `ratelimit.test.ts`                                                |
| Sessions      | `__Host-deck_sid`, HttpOnly, Secure, SameSite=Strict; only a SHA-256 of the token is stored; 15 min idle and 12 h absolute limits; expired sessions close their WebSockets           | [0005](adr/0005-sessions-csrf-and-sudo-mode.md)                                                    | `sessions.test.ts`, `http.test.ts`                                                 |
| CSRF          | `X-Deck: 1` and exact `Origin` on unsafe methods; Origin checked on WebSocket upgrades; terminal sockets need a single-use 30 s ticket                                               | [0005](adr/0005-sessions-csrf-and-sudo-mode.md)                                                    | `http.test.ts`, `term.test.ts`                                                     |
| Sudo mode     | Password again for terminals, chmod, permanent delete, empty trash and writes outside `SAFE_WRITE_ROOTS`; 10 min; rotates the session token; 5 failures revoke the session           | [0005](adr/0005-sessions-csrf-and-sudo-mode.md)                                                    | `http.test.ts`, `sudo.spec.ts`                                                     |
| Rate limits   | 300-request burst, 20/s per client; terminal input 1 MiB burst, 256 KiB/s                                                                                                            | [0005](adr/0005-sessions-csrf-and-sudo-mode.md), [0008](adr/0008-terminal-and-tmux-persistence.md) | `ratelimit.test.ts`                                                                |
| SSH           | Publickey only; pinned SHA-256 host key, no trust on first use; argv quoting for every command; `restrict,pty,from=` on the key                                                      | [0003](adr/0003-ssh-as-the-only-host-channel.md)                                                   | `hostkey.test.ts`, `quote.test.ts`                                                 |
| Path safety   | Normalize, check the roots, resolve symlinks (`realpath`), check again; no existence oracle outside the roots                                                                        | [0006](adr/0006-file-api-and-path-safety.md)                                                       | `paths.test.ts`, `fs.test.ts`, `files.spec.ts`                                     |
| Writes        | Temp file, fsync, atomic rename; size limits; overwritten and deleted files go to the trash                                                                                          | [0006](adr/0006-file-api-and-path-safety.md), [0007](adr/0007-trash-semantics.md)                  | `fs.test.ts`, `trash.test.ts`                                                      |
| Serving files | Sandbox CSP on raw files and zips; `nosniff`; inline only when the magic bytes match an image, audio or video type; SVG never inline as a document                                   | [0006](adr/0006-file-api-and-path-safety.md), [0013](adr/0013-csp-and-security-headers.md)         | `range.test.ts`, `csp.spec.ts`                                                     |
| Thumbnails    | sharp with a pixel limit, timeout, two at a time, magic-byte check, size cap                                                                                                         | [0018](adr/0018-thumbnails-and-image-handling.md)                                                  | `fs.test.ts`                                                                       |
| Browser       | CSP `default-src 'self'`, no `unsafe-eval`, `frame-ancestors 'none'`; COOP; strict Permissions-Policy; no third-party origins; no service worker                                     | [0013](adr/0013-csp-and-security-headers.md)                                                       | `csp.spec.ts` (fails on any CSP violation or off-origin request in every E2E test) |
| Audit         | Append-only SQLite table (UPDATE blocked by trigger); SHA-256 hash chain; detects edits, deleted rows and a deleted tail; retention keeps a checkpoint                               | [0010](adr/0010-audit-log-hash-chain.md)                                                           | `audit.test.ts` (unit and integration)                                             |
| Logging       | No passwords, tokens, cookies, keys, file contents or terminal data in logs; request logs carry the path only                                                                        | [0002](adr/0002-threat-model-and-trust-boundaries.md)                                              | `log.ts`, review                                                                   |
| Container     | Read-only root, uid 1001, all capabilities dropped, `no-new-privileges`, pids/memory/CPU limits, no published ports, no Docker socket, secrets as files; no npm in the runtime image | [0016](adr/0016-deployment-and-container-hardening.md)                                             | CI container smoke test                                                            |
| Supply chain  | Exact pins, `ignore-scripts`, three reviewed native builds, licence gate, `npm audit` at high, Dependabot                                                                            | [0017](adr/0017-dependency-and-supply-chain-policy.md)                                             | CI                                                                                 |

## Residual risks

These are accepted, not solved. Read them before relying on Deck.

1. **The SSH user is root-equivalent.** `qika` is in the `docker` group, and anyone who can talk to the Docker socket can become root. So anyone with an unlocked Deck session and sudo mode can become root on the host through the terminal. Sudo mode, the audit log and the idle lock only slow this down.
2. **A stolen unlocked session can read files.** Reading and downloading files inside the roots needs no sudo mode. Someone with a moment at your unlocked device, or a stolen session cookie, can read everything under `FS_ROOTS` until the session idles out (15 min) or you lock it.
3. **The proxy-header model rests on the network.** Deck trusts any process inside `TRUSTED_PROXY_CIDRS` that knows the shared secret. A compromised container on the `web` network can reach Deck directly. With the secret (for example read from Caddy's environment), it could claim to be `qika` and skip Authelia, though it still needs the Deck password. Keep the secret out of shared files, and keep the trusted range as small as practical.
4. **Cloudflare sees the traffic.** DNS is proxied, so Cloudflare terminates TLS and can see everything that passes, including file contents and terminal sessions. Deck's own password is sent through it too.
5. **The SSH key is in container memory.** A remote code execution bug in Deck or a dependency would expose the key and, through it, the host. The `from=` option limits where the key works, not what it can do.
6. **Terminal output is trusted to xterm.js.** Escape sequences from a hostile program are parsed by xterm.js in your browser. xterm.js does not run them as code, but parser bugs are possible.
7. **Image decoding on the server.** Thumbnails decode untrusted images with libvips through sharp. Limits reduce the impact; a decoder bug could still crash or compromise the container.
8. **Single password factor inside Deck.** Deck's own layer is one password; the second factor lives in Authelia. If Authelia is misconfigured with a `bypass` rule, Deck's password is the only barrier.
9. **`'unsafe-inline'` styles.** The CSP allows inline styles because xterm.js injects `<style>` elements. Scripts stay strict, but CSS injection is not blocked by the CSP.
10. **Framed apps are guarded by themselves, not by Deck.** When their URLs are set, Deck frames Hermes Agent, VS Code and OpenCode. Each acts on the host as `qika`, which is root-equivalent, and each has its own terminal. Each is protected only by Authelia two-factor and its own sign-in:
    - Hermes: a password.
    - VS Code: a connection token, which Caddy adds after Authelia. Inside Deck, VS Code is therefore guarded only by Authelia; the token keeps other containers on the `web` network from reaching it directly.
    - OpenCode: a password. OpenCode's API calls carry that password and skip Authelia. Caddy and OpenCode both check the password, which is 192 random bits. Whoever has the password can drive OpenCode, and so the host, without the second factor. The owner approved this on 2026-12-09.

    Deck's password, sudo mode, idle lock and audit log do not apply to these apps, and locking Deck does not sign them out. OpenCode stores the owner's AI provider credentials on the server ([ADR-0023](adr/0023-hermes-window.md)).

11. **Container logs need no sudo mode.** The Containers app shows any container's recent logs to an unlocked session; logs of other apps may contain their secrets. Each read is audited as `docker.logs` ([ADR-0100](adr/0100-docker-manager-over-ssh.md)).
12. **Long sessions by choice.** The owner's deployment keeps Authelia sessions for 1 idle day, 7 days at most, or 30 days with "remember me". It keeps Deck sessions for 12 idle hours and 7 days, with 60 minutes of sudo mode. A device left signed in, or a stolen cookie, gives access for that long ([ADR-0005](adr/0005-sessions-csrf-and-sudo-mode.md)). Lock Deck and sign out of Authelia on a shared device.

## Incident checklist

Work down the list; each step stands on its own.

1. **Stop Deck (kill switch):**
   ```sh
   ssh personal-server 'cd ~/infra/stacks/deck && docker compose stop'
   ```
2. **Cut its SSH access.** Remove the `deck-app` line from `~qika/.ssh/authorized_keys` on the host.
3. **Keep the evidence.** Before changing anything else, copy the data volume, which holds the audit log:
   ```sh
   docker run --rm -v deck_deck-data:/data -v "$PWD":/out alpine tar -C /data -czf /out/deck-data-incident.tgz .
   ```
4. **Check the audit chain and read the log:**
   ```sh
   docker compose run --rm deck-app node apps/server/dist/cli.js audit:verify
   ```
   Also look at `/var/log/auth.log` on the host for the Deck key's logins.
5. **Revoke all sessions** (also done by setting a new password):
   ```sh
   docker compose run --rm deck-app node apps/server/dist/cli.js sessions:revoke-all
   ```
6. **Rotate everything:**
   - the SSH key: [DEPLOY.md step 2](DEPLOY.md#2-create-decks-ssh-key-and-restrict-it-server), new key, old line removed
   - the proxy secret: [AUTHELIA.md](AUTHELIA.md#rotating-the-proxy-secret)
   - the Deck password: `user:set-password`
   - the Authelia password and second factor
7. **Check the host** for persistence the attacker may have left: new `authorized_keys` lines, cron jobs, systemd units, unknown containers (`docker ps -a`), changed sudoers.
8. **Redeploy** from a known-good commit ([DEPLOY.md](DEPLOY.md#rolling-back)), then start Deck again.

## Reporting

This is a personal project with one user. Security notes go to the repository owner directly, not into public issues.
