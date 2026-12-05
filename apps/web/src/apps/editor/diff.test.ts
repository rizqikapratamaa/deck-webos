import { describe, expect, it } from 'vitest';
import { lineDiff } from './diff';

const show = (a: string, b: string) => lineDiff(a, b).map((l) => l.op + l.text);

describe('lineDiff', () => {
  it('reports identical text as unchanged', () => {
    expect(show('a\nb', 'a\nb')).toEqual([' a', ' b']);
  });

  it('finds a changed line in the middle', () => {
    expect(show('a\nb\nc', 'a\nB\nc')).toEqual([' a', '-b', '+B', ' c']);
  });

  it('handles insertions and deletions', () => {
    expect(show('a\nc', 'a\nb\nc')).toEqual([' a', '+b', ' c']);
    expect(show('a\nb\nc', 'a\nc')).toEqual([' a', '-b', ' c']);
    expect(show('', 'x')).toEqual(['-', '+x']);
  });

  it('aligns moved blocks by longest common subsequence', () => {
    expect(show('x\na\nb\ny', 'x\nb\na\ny')).toEqual([' x', '-a', ' b', '+a', ' y']);
  });

  it('keeps every line of both sides', () => {
    const a = 'one\ntwo\nthree\nfour';
    const b = 'zero\ntwo\nfour\nfive';
    const d = lineDiff(a, b);
    expect(d.filter((l) => l.op !== '+').map((l) => l.text)).toEqual(a.split('\n'));
    expect(d.filter((l) => l.op !== '-').map((l) => l.text)).toEqual(b.split('\n'));
  });
});
