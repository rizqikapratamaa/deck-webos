# ADR-0003: SSH as the only host channel

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0002 (trust boundary Deck to host), ADR-0006 (SFTP for files), ADR-0008 (terminal channels), ADR-0009 (monitor exec), ADR-0016 (key installation, compose)

## Context

Deck runs in a container and must read files, run a terminal and monitor the host. The container must not hold root on the host. Node is not guaranteed on the host. The host's `sshd` already enforces the user's real permissions.

## Decision

1. The container never mounts `/`, `/var/run/docker.sock`, the home directory or any host path other than its own `/data` volume. All host access goes through **one** `ssh2` `Client` connection to `SSH_HOST:SSH_PORT` (default `host.docker.internal:22`) as `SSH_USER`.
2. Authentication is public key only, from `SSH_KEY_FILE` (`/run/secrets/deck_ssh_key`). Deck passes only `privateKey` to ssh2 with `authHandler: ['publickey']`: no `password`, no `agent`, `tryKeyboard` off, so no other method is attempted.
3. Host key pinning is mandatory. `SSH_HOST_KEY_SHA256` is required (no trust-on-first-use). Deck passes a `hostVerifier` and no `hostHash`; ssh2 then calls it with the raw host key blob (`node_modules/ssh2/lib/client.js` around L273-287: the key is hashed only when `cfg.hostHash` is one of the known algorithms). Deck computes `base64(sha256(blob))` without padding (OpenSSH `SHA256:` format) and compares it timing-safe with the configured value, accepted with or without the `SHA256:` prefix.
4. On mismatch: connection state `hostkey-mismatch`, audit event `ssh.hostkey_mismatch`, and retries only at the maximum backoff interval.
5. Keepalive: `keepaliveInterval` 15 000 ms, `keepaliveCountMax` 3. In `node_modules/ssh2/lib/client.js` (L712-723) each interval sends a ping; after more than `keepaliveCountMax` unanswered pings ssh2 emits an `Error('Keepalive timeout')` with `level: 'client-timeout'` and destroys the socket. Deck treats that like any disconnect. `readyTimeout` 20 000 ms.
6. Reconnect with exponential backoff from 1 s to 60 s, jitter ±20 %. State (`disconnected`, `connecting`, `connected`, `reconnecting`, `hostkey-mismatch`) is exposed to the UI LED through `GET /api/auth/state`. SSH connect, disconnect and host-key mismatch are audited (`ssh.connect`, `ssh.disconnect`, `ssh.hostkey_mismatch`).
7. One SFTP handle is cached and reopened after each reconnect. After each connect Deck resolves the home directory (`realpath .`), re-resolves the file roots and re-detects tmux before the state becomes `connected`.
8. `exec(argv)`: an SSH exec request carries one command string that the remote login shell interprets. Deck builds that string only with `shQuote` (POSIX single quoting: wrap in `'`, replace `'` with `'\''`, reject NUL) over an argv array. Raw input is never concatenated into a command. The monitor uses one constant command string through `execConstant` (ADR-0009). At most 2 execs run at once; each is bounded to 30 s and 4 MiB of output by default.
9. ssh2 runs as pure JS: its optional native `cpu-features` build is not compiled (ADR-0017).
10. On the host the key is installed in `authorized_keys` with `restrict,pty,from="<docker subnet>"` (ADR-0016).

## Alternatives

- **Mount `docker.sock`.** Rejected: equals root on the host for anyone who compromises the container.
- **Bind mount the home directory.** Rejected: bypasses `sshd` permission handling, cannot provide a terminal, and the container's uid mapping would decide access instead of the host account.
- **A helper daemon on the host.** Rejected: needs Node or another runtime on the host and a new privileged listener.
- **The `ssh` binary via `child_process`.** Rejected: adds OpenSSH client to the image and parsing of its output; ssh2 gives typed channels and SFTP in-process.
- **ssh2 `hostHash: 'sha256'`.** Rejected: it yields hex, not the `SHA256:base64` form that `ssh-keygen -lf` prints, which invites copy errors.
- **Several SSH connections (pool).** Rejected: one connection is one auditable choke point; channels are already multiplexed.

## Consequences

- File permissions are exactly those of `SSH_USER`. A container compromise yields the SSH key, which is limited by `from=` and `restrict` but still gives a shell as `qika`.
- Quoting assumes the SSH user's login shell is POSIX (`sh`, `bash`, `dash`, `zsh`). A `fish` or `csh` login shell would break `shQuote`; this is documented in `docs/DEPLOY.md`.
- OpenSSH's default `MaxSessions` is 10 channels per connection. Attached terminals (up to `TERMINAL_MAX_SESSIONS` = 6), the SFTP subsystem, the monitor and short execs share that budget; exhausting it surfaces as a channel-open error, not a hang.
- When the connection drops, every app sees errors until reconnect; terminals reattach to tmux afterwards (ADR-0008).

## Where it lives

`apps/server/src/ssh/connection.ts` (client, keepalive, backoff, state), `apps/server/src/ssh/hostkey.ts` (fingerprint compare), `apps/server/src/ssh/quote.ts` (`shQuote`, argv to command), `apps/server/src/ssh/sftp.ts` (cached SFTP handle), `apps/server/src/config.ts` (`SSH_*`).

## How to verify

- `apps/server/src/ssh/quote.test.ts`: quotes, spaces, `$`, backticks, newlines, unicode, NUL rejection, empty string and empty argv; each case round-trips through `/bin/sh`.
- `apps/server/src/ssh/hostkey.test.ts`: matching, mismatching, with and without `SHA256:` prefix, padding.
- `apps/server/test/integration/*.test.ts` (through `harness.ts`): every suite connects to the fake host with a pinned host key. Refusing a wrong pin and reconnecting after a fake-host restart have no automated test yet.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: the generic `shell(opts)` helper of §4.2 is used only for the no-tmux terminal fallback; tmux terminals use `exec` with a pty (ADR-0008).
- 2026-12-05: state names match `SshState` (`connected`, not `ready`); exec limits, audit action names and post-connect hooks documented; "How to verify" names the tests that exist (no integration `ssh.test.ts`).
