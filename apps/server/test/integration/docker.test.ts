import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuditPage, DockerContainer, DockerLogs, DockerStat } from '@deck/shared';
import { SKIP, startDeck, type Deck } from './harness.js';

// The fake host has a docker CLI stub (e2e/fakehost/docker) with three containers.
const A = 'a'.repeat(64);

describe.skipIf(SKIP)('containers, read-only (ADR-0100)', () => {
  let d: Deck;
  beforeAll(async () => {
    d = await startDeck();
  });
  afterAll(async () => {
    await d?.close();
  });

  it('lists containers (compose projects first) and their stats', async () => {
    const list = await d.json<DockerContainer[]>('/api/docker/containers');
    expect(list.map((c) => c.name)).toEqual([
      'web-app',
      'web-db',
      '$(touch /tmp/pwned) <b>odd</b>',
    ]);
    expect(list[0]).toMatchObject({
      project: 'shop',
      state: 'running',
      ports: '0.0.0.0:8080->80/tcp',
    });
    const stats = await d.json<DockerStat[]>('/api/docker/stats');
    expect(stats.find((s) => s.id === A)?.cpu).toBe('1.25%');
  });

  it('returns recent logs with stderr merged, and audits the read', async () => {
    const logs = await d.json<DockerLogs>(`/api/docker/logs?id=${A}&tail=100`);
    expect(logs.text).toContain('GET /item/100 200');
    expect(logs.text).toContain('warn: slow request');
    expect(logs.truncated).toBe(false);
    const audit = await d.json<AuditPage>('/api/audit?action=docker.logs');
    expect(audit.rows[0]).toMatchObject({ action: 'docker.logs', target: A, result: 'ok' });
  });

  it('refuses anything but a full id and a listed tail before reaching the host', async () => {
    for (const q of [
      `id=${A.slice(1)}`,
      `id=${encodeURIComponent(`${A}; touch /tmp/pwned`)}`,
      'id=web-app',
      `id=${A}&tail=7`,
      `id=${A}&tail=-1`,
    ]) {
      expect((await d.req(`/api/docker/logs?${q}`)).status, q).toBe(400);
    }
    expect((await d.req(`/api/docker/logs?id=${'d'.repeat(64)}`)).status).toBe(404);
    const probe = await d.s.ssh.exec(['test', '-e', '/tmp/pwned']);
    expect(probe.code).toBe(1);
  });
});
