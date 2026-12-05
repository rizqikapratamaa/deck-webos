import type { ListResponse, TrashItem } from '@deck/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HOME, q, SKIP, startDeck, type Deck } from './harness.js';

describe.skipIf(SKIP)('trash', () => {
  let d: Deck;
  beforeAll(async () => {
    d = await startDeck();
  });
  afterAll(async () => {
    await d?.close();
  });

  const names = async (p: string) =>
    (await d.json<ListResponse>(`/api/fs/list?path=${q(p)}`)).entries.map((e) => e.name);

  it('deletes to the trash with a sidecar and restores', async () => {
    await d.json('/api/fs/touch', { method: 'POST', json: { path: `${HOME}/docs/trash-me.txt` } });
    const item = await d.json<TrashItem>('/api/fs/entry', {
      method: 'DELETE',
      json: { path: `${HOME}/docs/trash-me.txt` },
    });
    expect(item.originalPath).toBe(`${HOME}/docs/trash-me.txt`);
    expect(await names(`${HOME}/docs`)).not.toContain('trash-me.txt');
    const day = item.deletedAt.slice(0, 10);
    expect(await names(`${HOME}/.deck-trash/${day}`)).toEqual(
      expect.arrayContaining([item.id, `${item.id}.json`]),
    );
    const list = await d.json<{ items: TrashItem[] }>('/api/fs/trash');
    expect(list.items.map((i) => i.id)).toContain(item.id);
    await d.json('/api/fs/trash/restore', { method: 'POST', json: { id: item.id } });
    expect(await names(`${HOME}/docs`)).toContain('trash-me.txt');
    expect(await names(`${HOME}/.deck-trash/${day}`)).not.toContain(item.id);
  });

  it('restores next to an existing file with onConflict=rename', async () => {
    await d.json('/api/fs/touch', { method: 'POST', json: { path: `${HOME}/docs/twice.txt` } });
    const item = await d.json<TrashItem>('/api/fs/entry', {
      method: 'DELETE',
      json: { path: `${HOME}/docs/twice.txt` },
    });
    await d.json('/api/fs/touch', { method: 'POST', json: { path: `${HOME}/docs/twice.txt` } });
    expect(
      (await d.req('/api/fs/trash/restore', { method: 'POST', json: { id: item.id } })).status,
    ).toBe(409);
    const r = await d.json<{ path: string }>('/api/fs/trash/restore', {
      method: 'POST',
      json: { id: item.id, onConflict: 'rename' },
    });
    expect(r.path).toBe(`${HOME}/docs/twice (1).txt`);
  });

  it('deletes folders recursively into the trash', async () => {
    await d.json('/api/fs/copy', {
      method: 'POST',
      json: { from: `${HOME}/tree`, to: `${HOME}/tree-2` },
    });
    const item = await d.json<TrashItem>('/api/fs/entry', {
      method: 'DELETE',
      json: { path: `${HOME}/tree-2` },
    });
    expect(item.type).toBe('dir');
  });

  it('deletes a symlink itself, never its target', async () => {
    const item = await d.json<TrashItem>('/api/fs/entry', {
      method: 'DELETE',
      json: { path: `${HOME}/escape-file` },
    });
    expect(item.type).toBe('symlink');
    await d.json('/api/fs/trash/restore', { method: 'POST', json: { id: item.id } });
  });

  it('refuses to trash something already in the trash', async () => {
    const r = await d.req('/api/fs/entry', {
      method: 'DELETE',
      json: { path: `${HOME}/.deck-trash` },
    });
    expect(r.status).toBe(403);
  });

  it('needs sudo to delete permanently or empty', async () => {
    await d.json('/api/fs/touch', { method: 'POST', json: { path: `${HOME}/docs/gone.txt` } });
    const item = await d.json<TrashItem>('/api/fs/entry', {
      method: 'DELETE',
      json: { path: `${HOME}/docs/gone.txt` },
    });
    expect(
      (await d.req('/api/fs/trash/delete', { method: 'POST', json: { id: item.id } })).status,
    ).toBe(403);
    expect((await d.req('/api/fs/trash/empty', { method: 'POST' })).status).toBe(403);
    await d.sudo();
    expect(
      (await d.req('/api/fs/trash/delete', { method: 'POST', json: { id: item.id } })).status,
    ).toBe(200);
    const emptied = await d.json<{ removed: number }>('/api/fs/trash/empty', { method: 'POST' });
    expect(emptied.removed).toBeGreaterThan(0);
    expect((await d.json<{ items: TrashItem[] }>('/api/fs/trash')).items).toEqual([]);
    const actions = d.s.audit.query({ action: 'trash.', pageSize: 50 }).rows.map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining(['trash.restore', 'trash.delete', 'trash.empty']),
    );
  });
});
