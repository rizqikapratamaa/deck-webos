import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuditPage, ScreenServerMessage } from '@deck/shared';
import { ORIGIN, SKIP, startDeck, type Deck } from './harness.js';

const OFFER = { description: { type: 'offer', sdp: 'v=0' } };
const ANSWER = { description: { type: 'answer', sdp: 'v=0' } };

describe.skipIf(SKIP)('second screen relay (ADR-0025)', () => {
  let d: Deck;
  beforeAll(async () => {
    d = await startDeck();
  });
  afterAll(async () => {
    await d?.close();
  });

  const open = async (role: string) => {
    const ws = new WebSocket(`${d.base.replace('http', 'ws')}/api/screen?role=${role}`, {
      headers: {
        origin: ORIGIN,
        cookie: d.cookie,
        'remote-user': 'qika',
        'x-deck-proxy-secret': 's'.repeat(40),
      },
    });
    const inbox: ScreenServerMessage[] = [];
    const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
    ws.on('message', (m) => inbox.push(JSON.parse(m.toString()) as ScreenServerMessage));
    await new Promise((r, j) => ws.once('open', r).once('error', j));
    const next = async () => {
      const start = Date.now();
      while (!inbox.length && Date.now() - start < 5000)
        await new Promise((r) => setTimeout(r, 20));
      return inbox.shift();
    };
    return { ws, next, closed, inbox };
  };

  it('relays signals between one sharer and its viewers, and nothing else', async () => {
    const v1 = await open('watch');
    expect(await v1.next()).toEqual({ t: 'idle' });

    const sh = await open('share');
    const join = await sh.next();
    expect(join?.t).toBe('join');
    const id = (join as { id: string }).id;

    sh.ws.send(JSON.stringify({ t: 'signal', to: id, data: OFFER }));
    expect(await v1.next()).toEqual({ t: 'signal', data: OFFER });
    v1.ws.send(JSON.stringify({ t: 'signal', data: ANSWER }));
    expect(await sh.next()).toEqual({ t: 'signal', from: id, data: ANSWER });

    // Malformed or oversized messages are dropped, not forwarded.
    v1.ws.send('not json');
    v1.ws.send(JSON.stringify({ t: 'signal', data: { evil: 1 } }));
    v1.ws.send(
      JSON.stringify({
        t: 'signal',
        data: { description: { type: 'offer', sdp: 'x'.repeat(40_000) } },
      }),
    );
    await new Promise((r) => setTimeout(r, 300));
    expect(sh.inbox).toEqual([]);

    // Viewers 2-4 fit; a fifth is refused.
    const more = [await open('watch'), await open('watch'), await open('watch')];
    const fifth = await open('watch');
    expect(await fifth.closed).toBe(4429);

    v1.ws.close();
    const seen = [await sh.next(), await sh.next(), await sh.next(), await sh.next()];
    expect(seen).toContainEqual({ t: 'leave', id });

    // A second sharer replaces the first; viewers stay.
    const sh2 = await open('share');
    expect(await sh.closed).toBe(4409);
    const joins = [await sh2.next(), await sh2.next(), await sh2.next()];
    expect(joins.every((m) => m?.t === 'join')).toBe(true);

    sh2.ws.close();
    for (const v of more) expect(await v.next()).toEqual({ t: 'idle' });
    for (const v of more) v.ws.close();

    const audit = await d.json<AuditPage>('/api/audit?action=screen.');
    expect(new Set(audit.rows.map((a) => a.action))).toEqual(
      new Set(['screen.share', 'screen.watch']),
    );
  });

  it('refuses an unknown role', async () => {
    const x = await open('spy');
    expect(await x.closed).toBe(4400);
  });
});
