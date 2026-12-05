import WebSocket from 'ws';
import type { TermCreated, TermInfo } from '@deck/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORIGIN, SKIP, startDeck, type Deck } from './harness.js';

/** Opens a terminal WebSocket and collects output. */
function attach(d: Deck, id: string, ticket: string) {
  const url = `${d.base.replace('http', 'ws')}/api/term/${id}?ticket=${encodeURIComponent(ticket)}&cols=100&rows=30`;
  const ws = new WebSocket(url, {
    headers: {
      origin: ORIGIN,
      cookie: d.cookie,
      'remote-user': 'qika',
      'x-deck-proxy-secret': 's'.repeat(40),
    },
  });
  let out = '';
  const control: unknown[] = [];
  ws.on('message', (data, isBinary) => {
    if (isBinary) out += data.toString();
    else control.push(JSON.parse(data.toString()));
  });
  const opened = new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
  });
  const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)));
  return {
    ws,
    opened,
    closed,
    control,
    output: () => out,
    async waitFor(re: RegExp, ms = 15_000) {
      const start = Date.now();
      while (!re.test(out)) {
        if (Date.now() - start > ms)
          throw new Error(`timeout waiting for ${re}; got ${JSON.stringify(out.slice(-500))}`);
        await new Promise((r) => setTimeout(r, 100));
      }
    },
    send(s: string) {
      ws.send(Buffer.from(s), { binary: true });
    },
  };
}

describe.skipIf(SKIP)('terminal gateway with tmux', () => {
  let d: Deck;
  beforeAll(async () => {
    d = await startDeck({ TERMINAL_MAX_SESSIONS: '3' });
  });
  afterAll(async () => {
    await d?.close();
  });

  it('detects tmux', async () => {
    const r = await d.json<{ tmux: boolean }>('/api/term');
    expect(r.tmux).toBe(true);
  });

  it('requires sudo mode to create a terminal', async () => {
    expect((await d.req('/api/term', { method: 'POST', json: {} })).status).toBe(403);
  });

  it('runs commands, survives a dropped WebSocket, then gets killed', async () => {
    await d.sudo();
    const t = await d.json<TermCreated>('/api/term', {
      method: 'POST',
      json: { cols: 100, rows: 30 },
    });
    expect(t.persistent).toBe(true);

    const a = attach(d, t.id, t.ticket);
    await a.opened;
    a.send('export DECK_MARK=persist-42; echo deck\r');
    await a.waitFor(/\ndeck\r?\n/);

    // Tickets are single use.
    const replay = attach(d, t.id, t.ticket);
    await expect(replay.opened.then(() => replay.closed)).resolves.toBe(4403);

    a.ws.terminate(); // dropped connection, not a clean close
    await new Promise((r) => setTimeout(r, 1000));
    const list = await d.json<{ sessions: TermInfo[] }>('/api/term');
    expect(list.sessions.find((s) => s.id === t.id)).toMatchObject({
      attached: 0,
      persistent: true,
    });

    await d.json('/api/auth/sudo/drop', { method: 'POST' });
    const { ticket } = await d.json<{ ticket: string }>(`/api/term/${t.id}/ticket`, {
      method: 'POST',
    });
    const b = attach(d, t.id, ticket);
    await b.opened;
    b.send('echo "mark=$DECK_MARK"\r');
    await b.waitFor(/mark=persist-42/);
    b.ws.send(JSON.stringify({ t: 'resize', cols: 120, rows: 40 }));
    b.ws.close();
    await b.closed;

    await d.json(`/api/term/${t.id}`, { method: 'DELETE' });
    const after = await d.json<{ sessions: TermInfo[] }>('/api/term');
    expect(after.sessions.find((s) => s.id === t.id)).toBeUndefined();
  });

  it('rejects a WebSocket from a foreign Origin', async () => {
    const url = `${d.base.replace('http', 'ws')}/api/term/0123456789ab?ticket=x`;
    const ws = new WebSocket(url, { headers: { origin: 'https://evil.test', cookie: d.cookie } });
    const status = await new Promise<number>((resolve) => {
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('error', () => resolve(-1));
    });
    expect(status).toBe(403);
  });

  it('enforces TERMINAL_MAX_SESSIONS and the janitor kills orphans', async () => {
    await d.sudo();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const t = await d.json<TermCreated>('/api/term', { method: 'POST', json: {} });
      const a = attach(d, t.id, t.ticket);
      await a.opened;
      a.send('echo ready\r');
      await a.waitFor(/ready/);
      a.ws.close();
      await a.closed;
      ids.push(t.id);
    }
    expect((await d.req('/api/term', { method: 'POST', json: {} })).status).toBe(409);

    // Pretend they were detached long ago, then run the janitor.
    d.s.db.prepare('UPDATE terminals SET last_detach_at = 0').run();
    const killed = await d.s.terminals.janitor();
    expect(killed.sort()).toEqual([...ids].sort());
    expect((await d.json<{ sessions: TermInfo[] }>('/api/term')).sessions).toEqual([]);
  });

  it('closes terminal WebSockets when the session ends', async () => {
    await d.sudo();
    const t = await d.json<TermCreated>('/api/term', { method: 'POST', json: {} });
    const a = attach(d, t.id, t.ticket);
    await a.opened;
    await d.json('/api/auth/logout', { method: 'POST' });
    expect(await a.closed).toBe(4401);
    const actions = d.s.audit
      .query({ action: 'terminal.', pageSize: 100 })
      .rows.map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'terminal.open',
        'terminal.attach',
        'terminal.detach',
        'terminal.kill',
      ]),
    );
    const all = JSON.stringify(d.s.audit.query({ pageSize: 500 }).rows);
    expect(all).not.toContain('persist-42'); // never keystrokes or output
  });
});
