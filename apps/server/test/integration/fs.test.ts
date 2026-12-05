import { request } from 'node:http';
import type { FsEntry, ListResponse, TextResponse } from '@deck/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HOME, ORIGIN, q, SKIP, startDeck, type Deck } from './harness.js';

describe.skipIf(SKIP)('files API against the fake host', () => {
  let d: Deck;
  beforeAll(async () => {
    d = await startDeck();
  });
  afterAll(async () => {
    await d?.close();
  });

  it('lists a folder with types, owners, symlink info and unicode names', async () => {
    const r = await d.json<ListResponse>(`/api/fs/list?path=${q(HOME)}`);
    expect(r.path).toBe(HOME);
    expect(r.writable).toBe(true);
    const by = Object.fromEntries(r.entries.map((e) => [e.name, e]));
    expect(by.docs!.type).toBe('dir');
    expect(by['ünï cødé']!.type).toBe('dir');
    expect(by['readonly.txt']!.mode).toBe(0o444);
    expect(by['readonly.txt']!.user).toBe('deck');
    expect(by.escape).toMatchObject({ type: 'symlink', target: '/etc', targetType: null });
    expect(by.inner).toMatchObject({ type: 'symlink', target: 'docs', targetType: 'dir' });
    expect(by['big-sparse.bin']!.size).toBe(2 * 1024 ** 3);
  });

  it('stats a single entry without following links', async () => {
    const e = await d.json<FsEntry>(`/api/fs/stat?path=${q(`${HOME}/escape-file`)}`);
    expect(e.type).toBe('symlink');
  });

  it.each([
    '/etc/passwd',
    `${HOME}/../../etc/passwd`,
    `${HOME}/escape/passwd`,
    `${HOME}/escape-file`,
    `${HOME}/docs/relative-escape`,
    '/',
    '/home',
  ])('denies reading %s (traversal / symlink escape)', async (p) => {
    const raw = await d.req(`/api/fs/raw?path=${q(p)}`);
    expect(raw.status).toBe(403);
    const text = await d.req(`/api/fs/text?path=${q(p)}`);
    expect(text.status).toBe(403);
  });

  it('denies listing through an escaping symlink', async () => {
    expect((await d.req(`/api/fs/list?path=${q(`${HOME}/escape`)}`)).status).toBe(403);
  });

  it('rejects relative and NUL paths', async () => {
    expect((await d.req(`/api/fs/list?path=docs`)).status).toBe(400);
    expect((await d.req(`/api/fs/list?path=${q(`${HOME}/a\0b`)}`)).status).toBe(400);
  });

  it('creates folders and files, renames with conflict policies', async () => {
    await d.json('/api/fs/mkdir', { method: 'POST', json: { path: `${HOME}/made` } });
    expect(
      (await d.req('/api/fs/mkdir', { method: 'POST', json: { path: `${HOME}/made` } })).status,
    ).toBe(409);
    await d.json('/api/fs/touch', { method: 'POST', json: { path: `${HOME}/made/a.txt` } });
    await d.json('/api/fs/touch', { method: 'POST', json: { path: `${HOME}/made/b.txt` } });
    const conflict = await d.req('/api/fs/rename', {
      method: 'POST',
      json: { from: `${HOME}/made/a.txt`, to: `${HOME}/made/b.txt` },
    });
    expect(conflict.status).toBe(409);
    const renamed = await d.json<{ path: string }>('/api/fs/rename', {
      method: 'POST',
      json: { from: `${HOME}/made/a.txt`, to: `${HOME}/made/b.txt`, onConflict: 'rename' },
    });
    expect(renamed.path).toBe(`${HOME}/made/b (1).txt`);
    const copied = await d.json<{ path: string }>('/api/fs/copy', {
      method: 'POST',
      json: { from: `${HOME}/tree`, to: `${HOME}/made/tree-copy` },
    });
    expect(copied.path).toBe(`${HOME}/made/tree-copy`);
    const leaf = await d.req(`/api/fs/raw?path=${q(`${HOME}/made/tree-copy/a/b/leaf.txt`)}`);
    expect(await leaf.text()).toBe('x');
    expect(
      (
        await d.req('/api/fs/rename', {
          method: 'POST',
          json: { from: `${HOME}/tree`, to: `${HOME}/tree/a/inside` },
        })
      ).status,
    ).toBe(400);
  });

  it('refuses to rename or delete a root', async () => {
    expect(
      (await d.req('/api/fs/rename', { method: 'POST', json: { from: HOME, to: `${HOME}/x` } }))
        .status,
    ).toBe(403);
    expect((await d.req('/api/fs/entry', { method: 'DELETE', json: { path: HOME } })).status).toBe(
      403,
    );
  });

  it('requires sudo for writes outside SAFE_WRITE_ROOTS', async () => {
    const denied = await d.req('/api/fs/touch', {
      method: 'POST',
      json: { path: '/srv/shared/new.txt' },
    });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ sudoRequired: true });
    await d.sudo();
    expect(
      (await d.req('/api/fs/touch', { method: 'POST', json: { path: '/srv/shared/new.txt' } }))
        .status,
    ).toBe(200);
    await d.json('/api/auth/sudo/drop', { method: 'POST' });
  });

  it('uploads atomically and refuses to overwrite without overwrite=1', async () => {
    const body = Buffer.alloc(300_000, 'a');
    const up = (overwrite = '0') =>
      d.req(
        `/api/fs/upload?path=${q(`${HOME}/docs`)}&name=${q('up load ✓.bin')}&overwrite=${overwrite}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
          body,
        },
      );
    const r = await up();
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ bytes: 300_000 });
    expect((await up()).status).toBe(409);
    expect((await up('1')).status).toBe(200);
    const list = await d.json<ListResponse>(`/api/fs/list?path=${q(`${HOME}/docs`)}`);
    expect(list.entries.filter((e) => e.name.includes('deck-part'))).toEqual([]);
    // The replaced version went to the trash, not into the void.
    const trash = await d.json<{ items: { originalPath: string }[] }>('/api/fs/trash');
    expect(trash.items.some((i) => i.originalPath === `${HOME}/docs/up load ✓.bin`)).toBe(true);
  });

  it('enforces MAX_UPLOAD_BYTES from Content-Length', async () => {
    const small = await startDeck({ MAX_UPLOAD_BYTES: '1000' });
    try {
      const r = await small.req(`/api/fs/upload?path=${q(`${HOME}/docs`)}&name=too-big.bin`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: Buffer.alloc(5000),
      });
      expect(r.status).toBe(413);
    } finally {
      await small.close();
    }
  });

  it('leaves no partial file behind when an upload is aborted mid-stream', async () => {
    const url = new URL(`${d.base}/api/fs/upload?path=${q(`${HOME}/docs`)}&name=aborted.bin`);
    await new Promise<void>((resolve) => {
      const req = request(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(10 * 1024 * 1024),
          'remote-user': 'qika',
          'x-deck-proxy-secret': 's'.repeat(40),
          'x-deck': '1',
          origin: ORIGIN,
          cookie: d.cookie,
        },
      });
      req.on('error', () => resolve());
      req.write(Buffer.alloc(512 * 1024, 1));
      setTimeout(() => {
        req.destroy();
        resolve();
      }, 500);
    });
    await new Promise((r) => setTimeout(r, 1500));
    const list = await d.json<ListResponse>(`/api/fs/list?path=${q(`${HOME}/docs`)}`);
    const names = list.entries.map((e) => e.name);
    expect(names).not.toContain('aborted.bin');
    expect(names.filter((n) => n.includes('aborted.bin'))).toEqual([]);
  });

  it('serves Range requests with 206, ETag and 304', async () => {
    const p = q(`${HOME}/docs/readme.txt`);
    const full = await d.req(`/api/fs/raw?path=${p}`);
    expect(full.status).toBe(200);
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(full.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(full.headers.get('content-security-policy')).toContain('sandbox');
    expect(full.headers.get('x-content-type-options')).toBe('nosniff');
    const etag = full.headers.get('etag')!;
    expect(await full.text()).toBe('hello from the fake host\n');
    const part = await d.req(`/api/fs/raw?path=${p}`, { headers: { range: 'bytes=6-9' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 6-9/25');
    expect(await part.text()).toBe('from');
    const cached = await d.req(`/api/fs/raw?path=${p}`, { headers: { 'if-none-match': etag } });
    expect(cached.status).toBe(304);
    const bad = await d.req(`/api/fs/raw?path=${p}`, { headers: { range: 'bytes=999-' } });
    expect(bad.status).toBe(416);
  });

  it('streams a range out of a large sparse file', async () => {
    const r = await d.req(`/api/fs/raw?path=${q(`${HOME}/big-sparse.bin`)}`, {
      headers: { range: 'bytes=1073741824-1073741827' },
    });
    expect(r.status).toBe(206);
    expect(Buffer.from(await r.arrayBuffer())).toEqual(Buffer.alloc(4));
  });

  it('never serves a fake image or SVG as an active document', async () => {
    const fake = await d.req(`/api/fs/raw?path=${q(`${HOME}/Pictures/not-really.png`)}`);
    expect(fake.headers.get('content-type')).toBe('application/octet-stream');
    expect(fake.headers.get('content-disposition')).toMatch(/^attachment/);
    const svg = await d.req(`/api/fs/raw?path=${q(`${HOME}/Pictures/vector.svg`)}`);
    expect(svg.headers.get('content-type')).toBe('image/svg+xml');
    expect(svg.headers.get('content-security-policy')).toBe(
      "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    );
    const jpg = await d.req(`/api/fs/raw?path=${q(`${HOME}/Pictures/landscape.jpg`)}`);
    expect(jpg.headers.get('content-disposition')).toMatch(/^inline/);
  });

  it('zips a folder', async () => {
    const r = await d.req(`/api/fs/zip?path=${q(`${HOME}/tree`)}`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/zip');
    const buf = Buffer.from(await r.arrayBuffer());
    expect(buf.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    expect(buf.includes(Buffer.from('a/b/leaf.txt'))).toBe(true);
  });

  it('edits text with If-Match conflict detection, preserving the mode', async () => {
    const p = q(`${HOME}/docs/edit.txt`);
    const t = await d.json<TextResponse>(`/api/fs/text?path=${p}`);
    expect(t.content).toBe('version one\n');
    const saved = await d.json<{ etag: string }>(`/api/fs/text?path=${p}`, {
      method: 'PUT',
      headers: { 'if-match': t.etag },
      json: { content: 'version two — edited\n' },
    });
    expect(saved.etag).not.toBe(t.etag);
    const stale = await d.req(`/api/fs/text?path=${p}`, {
      method: 'PUT',
      headers: { 'if-match': t.etag },
      json: { content: 'lost update' },
    });
    expect(stale.status).toBe(412);
    expect(await stale.json()).toMatchObject({ error: 'conflict', etag: saved.etag });
    expect((await d.json<TextResponse>(`/api/fs/text?path=${p}`)).content).toBe(
      'version two — edited\n',
    );
    const st = await d.json<FsEntry>(`/api/fs/stat?path=${p}`);
    expect(st.mode).toBe(0o644);
  });

  it('refuses binary and oversized text', async () => {
    expect((await d.req(`/api/fs/text?path=${q(`${HOME}/Pictures/landscape.jpg`)}`)).status).toBe(
      415,
    );
    expect((await d.req(`/api/fs/text?path=${q(`${HOME}/big-sparse.bin`)}`)).status).toBe(413);
  });

  it('reports permission errors from the host', async () => {
    const r = await d.req('/api/fs/touch', {
      method: 'POST',
      json: { path: `${HOME}/locked/new.txt` },
    });
    expect(r.status).toBe(403);
  });

  it('makes thumbnails and returns 204 for unsupported files', async () => {
    const t = await d.req(`/api/fs/thumb?path=${q(`${HOME}/Pictures/landscape.jpg`)}&size=128`);
    expect(t.status).toBe(200);
    expect(t.headers.get('content-type')).toBe('image/webp');
    expect((await d.req(`/api/fs/thumb?path=${q(`${HOME}/Pictures/phone.heic`)}`)).status).toBe(
      204,
    );
    expect((await d.req(`/api/fs/thumb?path=${q(`${HOME}/Pictures/not-really.png`)}`)).status).toBe(
      204,
    );
  });

  it('searches by name with a bounded find', async () => {
    const r = await d.json<{ results: string[] }>(`/api/fs/search?path=${q(HOME)}&q=${q('LEAF')}`);
    expect(r.results).toContain(`${HOME}/tree/a/b/leaf.txt`);
    const glob = await d.json<{ results: string[] }>(`/api/fs/search?path=${q(HOME)}&q=${q('*')}`);
    expect(glob.results).toEqual([]);
  });

  it('audits mutating operations with paths', async () => {
    const rows = d.s.audit.query({ action: 'fs.', pageSize: 200 }).rows;
    const actions = new Set(rows.map((r) => r.action));
    for (const a of [
      'fs.mkdir',
      'fs.touch',
      'fs.move',
      'fs.copy',
      'fs.upload',
      'fs.write',
      'fs.zip',
    ])
      expect(actions).toContain(a);
    expect(rows.find((r) => r.action === 'fs.write')!.target).toBe(`${HOME}/docs/edit.txt`);
    expect(d.s.audit.verify().ok).toBe(true);
  });
});
