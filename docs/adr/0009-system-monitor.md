# ADR-0009: System monitor

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0003 (exec over SSH), ADR-0015 (fixture tests), ADR-0105 (low-disk notifications would need polling without subscribers)

## Context

The monitor shows CPU, memory, disks, network, uptime and top processes of the host. Node is not on the host and the container cannot read host `/proc`, so data must come over SSH as text and be parsed in Deck.

## Decision

1. A server-side poller runs only while at least one `WS /api/monitor` subscriber exists. Interval: 2 s. The socket needs a Deck session (otherwise it closes with 4401) and is closed with the session.
2. Each tick runs **one** SSH exec of a constant command string (`MONITOR_COMMAND`, through `execConstant`) that prints `@@`-marked sections: `/proc/stat`, `/proc/meminfo`, `/proc/loadavg`, `/proc/uptime`, `/proc/net/dev`, `df -PkT`, and `ps -eo pid,user:32,pcpu,pmem,etime,comm --sort=-pcpu | head -n 26` (top 25 processes). No user input enters the command. Each tick is bounded to 5 s and 1 MiB of output; a failed tick sends `{"t": "error"}` instead of a frame.
3. Parsers are pure TypeScript functions, one per section.
4. CPU percentages (total and per core) come from `/proc/stat` deltas between ticks; the first frame has `cpu: null`.
5. `df`: pseudo filesystems are filtered out, as are mounts under `/snap`, `/var/lib/docker`, `/run`, `/proc`, `/sys` and `/dev` and duplicate mount points; `overlay` is kept only when mounted on `/`.
6. Network throughput excludes `lo`.
7. `ps` uses `comm`, not full `args`, so secrets passed on command lines are never sent to the browser. User names are widened to 32 characters (`user:32`) so long names are not replaced by uids.
8. Sparkline history is kept in the browser for the current window session only; nothing is stored server-side.

## Alternatives

- **One exec per source.** Rejected: 7 channels every 2 s would eat into the SSH `MaxSessions` budget and add latency.
- **`top -b -n1` or `vmstat`.** Rejected: output formats vary between procps versions; `/proc` files are stable.
- **A host agent (node_exporter, Netdata).** Rejected: new daemon on the host, new port, and against ADR-0003.
- **Full `args` in the process list.** Rejected: leaks tokens and passwords given on command lines.
- **Poll always and cache.** Rejected: wasted work; brief says poll only while open.

## Consequences

- No history beyond the open window; reopening starts empty.
- `comm` is at most 15 characters, so long names are cut and scripts show as their interpreter (`node`, `python3`).
- The process list shows processes of all users, as `ps` on the host does for any user.
- Parser bugs on odd hosts (many cores, containers, no swap, unicode) are caught only by fixtures; new oddities need a new fixture.

## Where it lives

`apps/server/src/monitor/parsers.ts`, `apps/server/src/monitor/poller.ts`, `apps/server/src/monitor/routes.ts`, `packages/shared/src/ws.ts` (frame type), `test-fixtures/monitor/`, `apps/web/src/apps/monitor/`.

## How to verify

- `apps/server/src/monitor/parsers.test.ts` with `test-fixtures/monitor/*`: many cores and CPU deltas, garbage input, missing swap, old kernels without `MemAvailable`, loopback excluded, pseudo-filesystem and duplicate filtering, container overlay root, long user names, spaces and unicode in commands, the process limit, section splitting. First-frame `cpu: null` is not unit-tested.
- `apps/server/test/integration/monitor.test.ts`: frames stream from the fake host only while subscribed.
- `e2e/tests/monitor.spec.ts`: the window shows live frames and the process table.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: all sources are read in one exec per tick with marked sections, instead of separate commands.
- 2026-12-05: the exact `ps` and `df` handling, tick bounds and error frames documented; "How to verify" matches the tests that exist.
