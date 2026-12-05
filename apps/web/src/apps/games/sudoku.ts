import { shuffle, type Difficulty, type Rand } from './common';

/** 81 cells, row-major, 0 = empty. */
export type Grid = number[];

export const GIVENS: Record<Difficulty, number> = { easy: 40, medium: 32, hard: 26 };

const box = (i: number) => Math.floor(i / 27) * 3 + Math.floor((i % 9) / 3);

/** The 20 cells sharing a row, column or box with each cell. */
export const PEERS: number[][] = Array.from({ length: 81 }, (_, i) => {
  const out: number[] = [];
  for (let j = 0; j < 81; j++) {
    if (j === i) continue;
    if (Math.floor(j / 9) === Math.floor(i / 9) || j % 9 === i % 9 || box(j) === box(i))
      out.push(j);
  }
  return out;
});

export const isPeer = (a: number, b: number) => PEERS[a]!.includes(b);

const popcount = (m: number) => {
  let n = 0;
  for (; m; m &= m - 1) n++;
  return n;
};

/** Counts solutions, stopping at `limit`. Returns 0 for a grid that already breaks a rule. */
export function countSolutions(grid: Grid, limit = 2): number {
  const g = [...grid];
  const rows = new Array<number>(9).fill(0);
  const cols = new Array<number>(9).fill(0);
  const boxes = new Array<number>(9).fill(0);
  for (let i = 0; i < 81; i++) {
    const v = g[i]!;
    if (!v) continue;
    const bit = 1 << v;
    const r = Math.floor(i / 9);
    const c = i % 9;
    const b = box(i);
    if ((rows[r]! | cols[c]! | boxes[b]!) & bit) return 0;
    rows[r]! |= bit;
    cols[c]! |= bit;
    boxes[b]! |= bit;
  }
  let count = 0;
  const search = (): void => {
    // Most-constrained cell first keeps the search tiny.
    let best = -1;
    let bestMask = 0;
    let bestN = 10;
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      const m = ~(rows[Math.floor(i / 9)]! | cols[i % 9]! | boxes[box(i)]!) & 0x3fe;
      const n = popcount(m);
      if (n === 0) return;
      if (n < bestN) {
        best = i;
        bestMask = m;
        bestN = n;
      }
    }
    if (best < 0) {
      count++;
      return;
    }
    const r = Math.floor(best / 9);
    const c = best % 9;
    const b = box(best);
    for (let v = 1; v <= 9 && count < limit; v++) {
      const bit = 1 << v;
      if (!(bestMask & bit)) continue;
      g[best] = v;
      rows[r]! |= bit;
      cols[c]! |= bit;
      boxes[b]! |= bit;
      search();
      g[best] = 0;
      rows[r]! &= ~bit;
      cols[c]! &= ~bit;
      boxes[b]! &= ~bit;
    }
  };
  search();
  return count;
}

const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

export function generateSolution(rand: Rand): Grid {
  const g: Grid = new Array<number>(81).fill(0);
  const fill = (i: number): boolean => {
    if (i === 81) return true;
    for (const v of shuffle(DIGITS, rand)) {
      if (PEERS[i]!.some((p) => g[p] === v)) continue;
      g[i] = v;
      if (fill(i + 1)) return true;
    }
    g[i] = 0;
    return false;
  };
  fill(0);
  return g;
}

/** Blanks cells in random order, keeping a blank only while the solution stays unique. */
export function makePuzzle(solution: Grid, givens: number, rand: Rand): Grid {
  const p = [...solution];
  let filled = 81;
  for (const i of shuffle([...p.keys()], rand)) {
    if (filled <= givens) break;
    const v = p[i]!;
    p[i] = 0;
    if (countSolutions(p) === 1) filled--;
    else p[i] = v;
  }
  return p;
}

export function generate(d: Difficulty, rand: Rand): { puzzle: Grid; solution: Grid } {
  const solution = generateSolution(rand);
  return { puzzle: makePuzzle(solution, GIVENS[d], rand), solution };
}

export function conflicts(g: Grid): boolean[] {
  return g.map((v, i) => v !== 0 && PEERS[i]!.some((p) => g[p] === v));
}

export const isSolved = (g: Grid) => g.every((v) => v !== 0) && !conflicts(g).some(Boolean);
