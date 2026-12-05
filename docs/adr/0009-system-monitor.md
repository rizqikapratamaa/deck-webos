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

1. A server-side poller runs only while at least one `WS /api/monitor` subscriber exists. Interval: 2 s.
2. Each tick runs **one** SSH exec of a constant command string that prints marked sections: `/proc/stat`, `/proc/meminfo`, `/proc/loadavg`, `/proc/uptime`, `/proc/net/dev`, `df -PkT`, and `ps -eo pid,user,pcpu,pmem,etime,comm --sort=-pcpu | head`. No user input enters the command.
3. Parsers are pure TypeScript functions, one per section.
4. CPU percentages (total and per core) come from `/proc/stat` deltas between ticks; the first frame has `cpu: null`.
5. `df`: pseudo filesystems are filtered out; `overlay` is kept only when mounted on `/`.
6. Network throughput excludes `lo`.
7. `ps` uses `comm`, not full `args`, so secrets passed on command lines are never sent to the browser.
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

- `apps/server/src/monitor/parsers.test.ts` with `test-fixtures/monitor/*`: many cores, container host, missing swap, long command names, unicode, first-frame `cpu: null`, pseudo-filesystem filtering.
- `apps/server/test/integration/monitor.test.ts`: frames arrive from the fake host; poller stops with no subscribers.
- `e2e/tests/monitor.spec.ts`: values update in the window.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: all sources are read in one exec per tick with marked sections, instead of separate commands.
