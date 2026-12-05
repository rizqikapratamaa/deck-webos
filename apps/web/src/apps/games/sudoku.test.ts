import { describe, expect, it } from 'vitest';
import { mulberry32 } from './common';
import { conflicts, countSolutions, generate, GIVENS, isSolved } from './sudoku';

describe('sudoku', () => {
  it('generates a valid solution and a puzzle with exactly one solution', () => {
    const rand = mulberry32(42);
    for (const d of ['easy', 'hard'] as const) {
      const { puzzle, solution } = generate(d, rand);
      expect(isSolved(solution)).toBe(true);
      expect(countSolutions(puzzle)).toBe(1);
      puzzle.forEach((v, i) => v && expect(v).toBe(solution[i]));
      const givens = puzzle.filter(Boolean).length;
      expect(givens).toBeGreaterThanOrEqual(GIVENS[d]);
      expect(givens).toBeLessThan(GIVENS[d] + 6);
    }
  });

  it('counts several solutions up to the limit and flags conflicts', () => {
    const empty = new Array<number>(81).fill(0);
    expect(countSolutions(empty, 2)).toBe(2);
    const bad = [...empty];
    bad[0] = 5;
    bad[8] = 5;
    expect(countSolutions(bad)).toBe(0);
    const c = conflicts(bad);
    expect(c[0] && c[8]).toBe(true);
    expect(c[1]).toBe(false);
  });
});
