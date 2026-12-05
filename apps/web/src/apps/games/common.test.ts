import { describe, expect, it } from 'vitest';
import { formatTime, isGameId, mulberry32, parseBest, shuffle } from './common';

describe('parseBest', () => {
  it('reads valid scores and drops anything malformed', () => {
    expect(parseBest(null)).toEqual({});
    expect(parseBest('not json')).toEqual({});
    expect(parseBest('[1,2]')).toEqual({});
    expect(parseBest('"x"')).toEqual({});
    expect(
      parseBest(
        JSON.stringify({ snake: 12, bounce: -1, blockfall: 'x', sudoku: { easy: 90, hard: null } }),
      ),
    ).toEqual({ snake: 12, sudoku: { easy: 90 } });
  });
});

describe('helpers', () => {
  it('formats times and recognises game ids', () => {
    expect(formatTime(65)).toBe('1:05');
    expect(isGameId('snake')).toBe(true);
    expect(isGameId('chess')).toBe(false);
  });
  it('shuffles reproducibly with a seed', () => {
    const a = shuffle([1, 2, 3, 4, 5], mulberry32(1));
    expect(shuffle([1, 2, 3, 4, 5], mulberry32(1))).toEqual(a);
    expect([...a].sort()).toEqual([1, 2, 3, 4, 5]);
  });
});
