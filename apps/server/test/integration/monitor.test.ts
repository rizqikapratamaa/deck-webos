import WebSocket from 'ws';
import type { MonitorFrame } from '@deck/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORIGIN, SKIP, startDeck, type Deck } from './harness.js';

describe.skipIf(SKIP)('monitor', () => {
  let d: Deck;
  beforeAll(async () => {
    d = await startDeck();
  });
  afterAll(async () => {
    await d?.close();
  });

  it('streams live frames only while subscribed', async () => {
    expect(d.s.monitor.active).toBe(false);
    const ws = new WebSocket(`${d.base.replace('http', 'ws')}/api/monitor`, {
      headers: {
        origin: ORIGIN,
        cookie: d.cookie,
        'remote-user': 'qika',
        'x-deck-proxy-secret': 's'.repeat(40),
      },
    });
    const frames: MonitorFrame[] = [];
    ws.on('message', (m) => frames.push(JSON.parse(m.toString())));
    const start = Date.now();
    while (frames.length < 2 && Date.now() - start < 15_000)
      await new Promise((r) => setTimeout(r, 100));
    expect(d.s.monitor.active).toBe(true);
    const f = frames[1]!;
    expect(f.t).toBe('frame');
    expect(f.mem.totalBytes).toBeGreaterThan(0);
    expect(f.cpu?.cores.length).toBeGreaterThan(0);
    expect(f.uptimeSec).toBeGreaterThan(0);
    expect(f.disks.some((x) => x.mount === '/')).toBe(true);
    expect(f.procs.some((p) => p.command.includes('sshd'))).toBe(true);
    ws.close();
    await new Promise((r) => setTimeout(r, 300));
    expect(d.s.monitor.active).toBe(false);
  });
});
