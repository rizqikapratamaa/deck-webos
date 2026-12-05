import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsError } from '../ssh/sftp.js';
import { insideAny, isInside, normalizeInput, resolvePath } from './paths.js';

/**
 * A fake filesystem for realpath: directories/files plus symlinks. Resolution follows
 * links component by component like realpath(3).
 */
const links: Record<string, string> = {
  '/home/qika/escape': '/etc',
  '/home/qika/escape-file': '/etc/passwd',
  '/home/qika/inner': '/home/qika/docs',
  '/home/qika/rel': '../qika/docs',
  '/home/qika/docs/loop': '/home/qika/docs/loop2',
  '/home/qika/docs/loop2': '/home/qika/docs/loop',
  '/srv/media/back': '/home/qika',
};
const exists = new Set([
  '/',
  '/home',
  '/home/qika',
  '/home/qika/docs',
  '/home/qika/docs/a.txt',
  '/home/qika/ünï cødé',
  '/home/qika/ünï cødé/文件.txt',
  '/etc',
  '/etc/passwd',
  '/srv',
  '/srv/media',
]);

async function realpath(p: string, depth = 0): Promise<string> {
  if (depth > 20) throw Object.assign(new Error('ELOOP'), { code: 4 });
  let cur = '/';
  for (const part of p.split('/').filter(Boolean)) {
    const next = posix.join(cur, part);
    const target = links[next];
    if (target !== undefined) {
      cur = await realpath(posix.resolve(cur, target), depth + 1);
    } else if (exists.has(next)) {
      cur = next;
    } else {
      throw Object.assign(new Error('ENOENT'), { code: 2 });
    }
  }
  return cur;
}

const roots = ['/home/qika', '/srv/media'];
const follow = (p: unknown) => resolvePath(p, roots, realpath, 'follow');
const nofollow = (p: unknown) => resolvePath(p, roots, realpath, 'nofollow');

async function denied(p: Promise<unknown>, status = 403) {
  await expect(p).rejects.toBeInstanceOf(FsError);
  await expect(p).rejects.toMatchObject({ status });
}

describe('normalizeInput', () => {
  it.each([
    ['/home/qika/', '/home/qika'],
    ['/home/qika//docs///', '/home/qika/docs'],
    ['//home/qika', '/home/qika'],
    ['///', '/'],
    ['/home/./qika/./docs', '/home/qika/docs'],
    ['/home/qika/docs/..', '/home/qika'],
    ['/../../home/qika', '/home/qika'],
  ])('%s → %s', (input, out) => {
    expect(normalizeInput(input)).toBe(out);
  });

  it.each([
    [''],
    ['relative/path'],
    ['./x'],
    ['~/x'],
    ['/a\0b'],
    [`/${'a'.repeat(5000)}`],
    [42],
    [null],
  ])('rejects %j', (input) => {
    expect(() => normalizeInput(input)).toThrow(FsError);
  });
});

describe('isInside', () => {
  it('does not treat a prefix sibling as inside', () => {
    expect(isInside('/home/qika2', '/home/qika')).toBe(false);
    expect(isInside('/home/qika', '/home/qika')).toBe(true);
    expect(isInside('/home/qika/x', '/home/qika')).toBe(true);
    expect(isInside('/anything', '/')).toBe(true);
    expect(insideAny('/srv/media/x', roots)).toBe(true);
  });
});

describe('resolvePath traversal', () => {
  it('allows plain paths inside roots', async () => {
    await expect(follow('/home/qika/docs/a.txt')).resolves.toBe('/home/qika/docs/a.txt');
    await expect(follow('/home/qika')).resolves.toBe('/home/qika');
    await expect(follow('/home/qika/')).resolves.toBe('/home/qika');
  });

  it.each([
    '/home/qika/..',
    '/home/qika/../..',
    '/home/qika/../../etc/passwd',
    '/home/qika/docs/../../../etc',
    '/home/../etc/passwd',
    '/../etc',
    '/etc/passwd',
    '/home/qika2',
    '/',
    '/srv',
  ])('denies %s', async (p) => {
    await denied(follow(p));
    await denied(nofollow(p));
  });

  it('allows .. that stays inside', async () => {
    await expect(follow('/home/qika/docs/../docs/./a.txt')).resolves.toBe('/home/qika/docs/a.txt');
    await expect(follow('/srv/media/../media')).resolves.toBe('/srv/media');
  });

  it('handles unicode names', async () => {
    await expect(follow('/home/qika/ünï cødé/文件.txt')).resolves.toBe(
      '/home/qika/ünï cødé/文件.txt',
    );
  });

  it('reports missing files inside roots as 404', async () => {
    await denied(follow('/home/qika/missing.txt'), 404);
  });

  it('never touches the filesystem for paths outside roots (no existence oracle)', async () => {
    let calls = 0;
    const counting = async (p: string) => {
      calls++;
      return realpath(p);
    };
    await denied(resolvePath('/etc/shadow', roots, counting, 'follow'));
    await denied(resolvePath('/etc/does-not-exist', roots, counting, 'follow'));
    expect(calls).toBe(0);
  });
});

describe('resolvePath symlinks', () => {
  it('denies following a link that escapes the roots', async () => {
    await denied(follow('/home/qika/escape'));
    await denied(follow('/home/qika/escape/passwd'));
    await denied(follow('/home/qika/escape-file'));
  });

  it('allows acting on an escaping link itself in nofollow mode', async () => {
    await expect(nofollow('/home/qika/escape')).resolves.toBe('/home/qika/escape');
    await expect(nofollow('/home/qika/escape-file')).resolves.toBe('/home/qika/escape-file');
  });

  it('denies paths *through* an escaping link even in nofollow mode', async () => {
    await denied(nofollow('/home/qika/escape/passwd'));
  });

  it('follows links that stay inside (absolute, relative, cross-root)', async () => {
    await expect(follow('/home/qika/inner/a.txt')).resolves.toBe('/home/qika/docs/a.txt');
    await expect(follow('/home/qika/rel/a.txt')).resolves.toBe('/home/qika/docs/a.txt');
    await expect(follow('/srv/media/back/docs')).resolves.toBe('/home/qika/docs');
  });

  it('surfaces symlink loops as errors, not hangs', async () => {
    await expect(follow('/home/qika/docs/loop')).rejects.toBeTruthy();
  });

  it('creates new entries under a resolved parent', async () => {
    await expect(nofollow('/home/qika/docs/new-file.txt')).resolves.toBe(
      '/home/qika/docs/new-file.txt',
    );
    await expect(nofollow('/home/qika/inner/new.txt')).resolves.toBe('/home/qika/docs/new.txt');
    await denied(nofollow('/home/qika/missing-dir/new.txt'), 404);
  });

  it.each([
    '/home/qika/docs/a.txt/..',
    '/home/qika/./docs/../docs/a.txt',
    '/home/qika//docs//a.txt/',
  ])('normalises %s before resolving', async (p) => {
    await expect(follow(p)).resolves.toMatch(/^\/home\/qika/);
  });
});
