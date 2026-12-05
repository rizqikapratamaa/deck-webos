import { describe, expect, it } from 'vitest';
import { etagFor, etagListMatches, ifRangeAllows, notModified, parseRange } from './range.js';
import { contentDisposition, magicMatches, rawDisposition } from './mime.js';

describe('parseRange', () => {
  it.each([
    ['bytes=0-99', 1000, { start: 0, end: 99 }],
    ['bytes=500-', 1000, { start: 500, end: 999 }],
    ['bytes=-100', 1000, { start: 900, end: 999 }],
    ['bytes=-5000', 1000, { start: 0, end: 999 }],
    ['bytes=900-5000', 1000, { start: 900, end: 999 }],
    ['bytes=1000-', 1000, 'unsatisfiable'],
    ['bytes=5-2', 1000, 'unsatisfiable'],
    ['bytes=-0', 1000, 'unsatisfiable'],
    ['bytes=0-1,5-6', 1000, null],
    ['items=0-1', 1000, null],
    ['bytes=-', 1000, null],
    [undefined, 1000, null],
  ])('%s of %i → %j', (h, size, want) => {
    expect(parseRange(h, size)).toEqual(want);
  });
});

describe('ETag and conditionals', () => {
  const etag = etagFor(1234, 1_700_000_000);
  it('builds a strong size-mtime tag', () => {
    expect(etag).toBe('"4d2-6553f100"');
  });
  it('matches lists and wildcards', () => {
    expect(etagListMatches(`"x", ${etag}`, etag)).toBe(true);
    expect(etagListMatches('*', etag)).toBe(true);
    expect(etagListMatches(`W/${etag}`, etag)).toBe(false);
    expect(etagListMatches(`W/${etag}`, etag, true)).toBe(true);
    expect(etagListMatches(undefined, etag)).toBe(false);
  });
  it('answers 304 conditions', () => {
    expect(notModified({ ifNoneMatch: etag }, etag, 1)).toBe(true);
    expect(notModified({ ifNoneMatch: '"other"' }, etag, 1)).toBe(false);
    expect(
      notModified(
        { ifModifiedSince: new Date(2_000_000_000_000).toUTCString() },
        etag,
        1_700_000_000,
      ),
    ).toBe(true);
    expect(
      notModified(
        { ifModifiedSince: new Date(1_000_000_000_000).toUTCString() },
        etag,
        1_700_000_000,
      ),
    ).toBe(false);
  });
  it('evaluates If-Range', () => {
    expect(ifRangeAllows(undefined, etag, 1)).toBe(true);
    expect(ifRangeAllows(etag, etag, 1)).toBe(true);
    expect(ifRangeAllows('"stale"', etag, 1)).toBe(false);
  });
});

describe('raw content types', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  it('serves allowlisted images inline only when the magic bytes agree', () => {
    expect(rawDisposition('a.png', png)).toEqual({ type: 'image/png', inline: true });
    expect(rawDisposition('a.png', Buffer.from('<html><script>'))).toEqual({
      type: 'application/octet-stream',
      inline: false,
    });
    expect(magicMatches('image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
  });
  it('never serves HTML or scripts inline', () => {
    for (const n of ['x.html', 'x.htm', 'x.js', 'x.mjs', 'x.xml'])
      expect(rawDisposition(n, null)).toEqual({ type: 'application/octet-stream', inline: false });
    expect(rawDisposition('notes.txt', null)).toEqual({
      type: 'text/plain; charset=utf-8',
      inline: true,
    });
    expect(rawDisposition('x.exe', null)).toEqual({
      type: 'application/octet-stream',
      inline: false,
    });
    expect(rawDisposition('x.pdf', null).inline).toBe(false);
  });
  it('encodes any filename safely', () => {
    expect(contentDisposition('attachment', 'a "b"\r\n文件.txt')).toBe(
      `attachment; filename="a _b___??.txt"; filename*=UTF-8''a%20%22b%22%0D%0A%E6%96%87%E4%BB%B6.txt`.replace(
        '??',
        '__',
      ),
    );
  });
});
