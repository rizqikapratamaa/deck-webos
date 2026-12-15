import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuditPage, CleanupResult, CleanupState } from '@deck/shared';
import { SKIP, startDeck, type Deck } from './harness.js';

// The fake host's docker stub (e2e/fakehost/docker) answers `system df` and both prunes.
describe.skipIf(SKIP)('cleanup (ADR-0024)', () => {
  let d: Deck;
  beforeAll(async () => {
    d = await startDeck();
  });
  afterAll(async () => {
    await d?.close();
  });

  it('shows the disk and what Docker can free', async () => {
    const st = await d.json<CleanupState>('/api/cleanup');
    expect(st.disk.size).toBeGreaterThan(0);
    expect(st.docker.map((r) => r.type)).toEqual(['Images', 'Build Cache']);
  });

  it('prunes only in sudo mode, only known targets, and audits it', async () => {
    const post = (t: string) => d.req(`/api/cleanup/${t}`, { method: 'POST' });
    expect((await post('images')).status).toBe(403);
    await d.sudo();
    expect((await post('volumes')).status).toBe(400);
    expect((await post('images')).status).toBe(200);
    const r = await d.json<CleanupResult>('/api/cleanup/build-cache', { method: 'POST' });
    expect(r.reclaimed).toBe('11.86GB');
    const audit = await d.json<AuditPage>('/api/audit?action=cleanup.');
    expect(audit.rows.map((a) => a.action)).toEqual(['cleanup.build-cache', 'cleanup.images']);
    expect(audit.rows[0]).toMatchObject({ result: 'ok', detail: { reclaimed: '11.86GB' } });
  });
});
