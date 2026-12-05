import { describe, expect, it } from 'vitest';
import type { FsEntry } from '@deck/shared';
import {
  crumbs,
  freeName,
  parseOctal,
  rangeNames,
  relativeTo,
  resolveInput,
  sortEntries,
  toOctal,
  visibleRange,
} from './logic';

const e = (name: string, type: FsEntry['type'], size = 0, mtime = 0, mode = 0o644): FsEntry => ({
  name,
  path: `/d/${name}`,
  type,
  size,
  mtime,
  mode,
  uid: 0,
  gid: 0,
  user: null,
  group: null,
  target: null,
  targetType: type === 'symlink' ? 'dir' : null,
  mime: null,
});

describe('files logic', () => {
  const list = [
    e('b.txt', 'file', 30, 3),
    e('a10.txt', 'file', 10, 1),
    e('a2.txt', 'file', 20, 2),
    e('zdir', 'dir'),
    e('link', 'symlink'),
    e('.hidden', 'file'),
  ];

  it('sorts folders first, natural names, hidden filter', () => {
    const names = (s: FsEntry[]) => s.map((x) => x.name);
    expect(names(sortEntries(list, { key: 'name', dir: 1 }, false))).toEqual([
      'link',
      'zdir',
      'a2.txt',
      'a10.txt',
      'b.txt',
    ]);
    expect(names(sortEntries(list, { key: 'name', dir: -1 }, true))).toEqual([
      'zdir',
      'link',
      'b.txt',
      'a10.txt',
      'a2.txt',
      '.hidden',
    ]);
    expect(names(sortEntries(list, { key: 'size', dir: -1 }, false)).slice(2)).toEqual([
      'b.txt',
      'a2.txt',
      'a10.txt',
    ]);
    expect(names(sortEntries(list, { key: 'mtime', dir: 1 }, false)).slice(2)).toEqual([
      'a10.txt',
      'a2.txt',
      'b.txt',
    ]);
  });

  it('selects ranges in either direction', () => {
    expect(rangeNames(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['b', 'c', 'd']);
    expect(rangeNames(['a', 'b'], 0, 0)).toEqual(['a']);
  });

  it('picks free names', () => {
    expect(freeName('a.txt', new Set())).toBe('a.txt');
    expect(freeName('a.txt', new Set(['a.txt', 'a (2).txt']))).toBe('a (3).txt');
    expect(freeName('dir', new Set(['dir']))).toBe('dir (2)');
    expect(freeName('.env', new Set(['.env']))).toBe('.env (2)');
    expect(freeName('x.tar.gz', new Set(['x.tar.gz']))).toBe('x.tar (2).gz');
  });

  it('builds breadcrumbs', () => {
    expect(crumbs('/')).toEqual([{ name: '/', path: '/' }]);
    expect(crumbs('/home/q')).toEqual([
      { name: '/', path: '/' },
      { name: 'home', path: '/home' },
      { name: 'q', path: '/home/q' },
    ]);
  });

  it('parses typed paths', () => {
    expect(resolveInput('  ', '/a', '/h')).toBeNull();
    expect(resolveInput('~', '/a', '/home/q')).toBe('/home/q');
    expect(resolveInput('~/x/', '/a', '/home/q')).toBe('/home/q/x');
    expect(resolveInput('b/../c', '/a', '/h')).toBe('/a/c');
    expect(resolveInput('//etc/./x//', '/a', '/h')).toBe('/etc/x');
    expect(resolveInput('/../..', '/a', '/h')).toBe('/');
  });

  it('makes paths relative to a search root', () => {
    expect(relativeTo('/a', '/a/b/c')).toBe('b/c');
    expect(relativeTo('/', '/a')).toBe('a');
    expect(relativeTo('/a', '/ab')).toBe('/ab');
  });

  it('computes the visible window', () => {
    expect(visibleRange(0, 100, 10, 1000, 0)).toEqual([0, 10]);
    expect(visibleRange(500, 100, 10, 1000, 2)).toEqual([48, 62]);
    expect(visibleRange(9990, 100, 10, 1000, 2)).toEqual([997, 1000]);
    expect(visibleRange(0, 100, 10, 0)).toEqual([0, 0]);
  });

  it('converts octal modes', () => {
    expect(parseOctal('755')).toBe(0o755);
    expect(parseOctal('4755')).toBe(0o4755);
    expect(parseOctal('789')).toBeNull();
    expect(parseOctal('75')).toBeNull();
    expect(toOctal(0o644)).toBe('644');
    expect(toOctal(0o1777)).toBe('1777');
    expect(toOctal(0o7)).toBe('007');
  });
});
