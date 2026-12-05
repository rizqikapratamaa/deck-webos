# ADR-0101: systemd status and journalctl viewer

## Status

Proposed (phase 2, not built)

## Date

2026-12-05

## Related

ADR-0003 (`exec(argv)`), ADR-0005 (sudo mode), ADR-0009 (polling only while open)

## Context

The user wants to see the state of systemd services and read their journals from Deck. The SSH user `qika` has no passwordless sudo, so anything needing root on the host cannot run unattended.

## Proposed decision

1. Read-only: `systemctl list-units --type=service --output=json` (or `--plain --no-legend` where JSON is unsupported) and `systemctl status <unit> --no-pager`.
2. Journal: `journalctl -u <unit> -n N -o json --no-pager`, and `-f` streamed over a WebSocket only while the window is open.
3. Unit names must match a unit from Deck's own listing before they reach argv.
4. No start/stop/restart in this ADR: on this host they require `sudo` with a password, which Deck will not handle.

## Alternatives

- **Passwordless sudo for selected `systemctl` commands.** Rejected here: a host-side change that widens what a stolen SSH key can do; would need its own ADR.
- **Reading journal files from disk over SFTP.** Rejected: binary format, permission-restricted.

## Security considerations

- Journals contain secrets logged by other services; display only, never persist, cache or log.
- System journal access needs group `systemd-journal` or `adm`; `qika` is in neither, so without a host change only the user journal and limited system data are visible. Adding `qika` to those groups widens what the SSH key can read.
- Streaming `-f` holds an SSH channel (ADR-0003 `MaxSessions`).

## Open questions

- Does the user accept adding `qika` to `systemd-journal`? Without it the feature shows little.
- Is `--output=json` available on the host's systemd version?
- Is service control wanted later, and through what mechanism?

## Before acceptance

- Host group decision recorded.
- Parsers with fixtures for both output formats.
- Fake host gains a systemd stub or recorded outputs for integration tests.

## Changelog

- 2026-12-05: Proposed.
