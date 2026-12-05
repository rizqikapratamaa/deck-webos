import { shuffle, type Rand } from './common';

export const COLS = 12;
export const ROWS = 22;

/** Piece kinds 0-6: I, O, T, S, Z, J, L. */
export type Kind = number;
export interface Pt {
  x: number;
  y: number;
}
export interface Piece {
  kind: Kind;
  rot: number;
  x: number;
  y: number;
}
export interface BfState {
  /** COLS * ROWS, row-major; 0 = empty, otherwise kind + 1. */
  board: number[];
  piece: Piece;
  next: Kind;
  bag: Kind[];
  score: number;
  lines: number;
  level: number;
  over: boolean;
}

const BASE = [
  ['....', '####', '....', '....'],
  ['##', '##'],
  ['.#.', '###', '...'],
  ['.##', '##.', '...'],
  ['##.', '.##', '...'],
  ['#..', '###', '...'],
  ['..#', '###', '...'],
];

/** SHAPES[kind][rot] = cells inside the piece's rotation box. */
export const SHAPES: Pt[][][] = BASE.map((rows) => {
  const n = rows.length;
  let cells: Pt[] = [];
  rows.forEach((row, y) => [...row].forEach((ch, x) => ch === '#' && cells.push({ x, y })));
  const out = [cells];
  for (let r = 1; r < 4; r++) {
    cells = cells.map(({ x, y }) => ({ x: n - 1 - y, y: x }));
    out.push(cells);
  }
  return out;
});
const SIZE = BASE.map((rows) => rows.length);

const KICKS = [
  [0, 0],
  [-1, 0],
  [1, 0],
  [0, -1],
  [-2, 0],
  [2, 0],
] as const;

export const LINE_SCORE = [0, 100, 300, 500, 800];

export const cells = (p: Piece): Pt[] =>
  SHAPES[p.kind]![p.rot]!.map((c) => ({ x: c.x + p.x, y: c.y + p.y }));

export const collides = (board: number[], p: Piece) =>
  cells(p).some(
    ({ x, y }) => x < 0 || x >= COLS || y < 0 || y >= ROWS || board[y * COLS + x] !== 0,
  );

export const emptyBoard = () => new Array<number>(COLS * ROWS).fill(0);

export function spawn(kind: Kind): Piece {
  return { kind, rot: 0, x: Math.floor((COLS - SIZE[kind]!) / 2), y: 0 };
}

/** 7-bag: every kind once per seven pieces, in random order. */
export function takeFromBag(bag: Kind[], rand: Rand): [Kind, Kind[]] {
  const b = bag.length ? bag : shuffle([0, 1, 2, 3, 4, 5, 6], rand);
  return [b[0]!, b.slice(1)];
}

export function tryMove(board: number[], p: Piece, dx: number, dy: number): Piece | null {
  const q = { ...p, x: p.x + dx, y: p.y + dy };
  return collides(board, q) ? null : q;
}

export function tryRotate(board: number[], p: Piece, dir: 1 | -1): Piece | null {
  const rot = (p.rot + dir + 4) % 4;
  for (const [dx, dy] of KICKS) {
    const q = { ...p, rot, x: p.x + dx, y: p.y + dy };
    if (!collides(board, q)) return q;
  }
  return null;
}

export function clearLines(board: number[]): { board: number[]; cleared: number } {
  const kept: number[][] = [];
  for (let y = 0; y < ROWS; y++) {
    const row = board.slice(y * COLS, (y + 1) * COLS);
    if (row.some((v) => v === 0)) kept.push(row);
  }
  const cleared = ROWS - kept.length;
  return { board: [...new Array<number>(cleared * COLS).fill(0), ...kept.flat()], cleared };
}

export function newBlockfall(rand: Rand): BfState {
  const [first, bag1] = takeFromBag([], rand);
  const [next, bag] = takeFromBag(bag1, rand);
  return {
    board: emptyBoard(),
    piece: spawn(first),
    next,
    bag,
    score: 0,
    lines: 0,
    level: 1,
    over: false,
  };
}

function lockAndNext(s: BfState, rand: Rand): BfState {
  const board = [...s.board];
  for (const { x, y } of cells(s.piece)) board[y * COLS + x] = s.piece.kind + 1;
  const { board: clearedBoard, cleared } = clearLines(board);
  const lines = s.lines + cleared;
  const piece = spawn(s.next);
  const [next, bag] = takeFromBag(s.bag, rand);
  return {
    board: clearedBoard,
    piece,
    next,
    bag,
    score: s.score + LINE_SCORE[cleared]! * s.level,
    lines,
    level: 1 + Math.floor(lines / 10),
    over: collides(clearedBoard, piece),
  };
}

export function move(s: BfState, dx: number): BfState {
  const p = s.over ? null : tryMove(s.board, s.piece, dx, 0);
  return p ? { ...s, piece: p } : s;
}

export function rotate(s: BfState, dir: 1 | -1 = 1): BfState {
  const p = s.over ? null : tryRotate(s.board, s.piece, dir);
  return p ? { ...s, piece: p } : s;
}

/** One row down, or lock when the piece rests on something. */
export function gravity(s: BfState, rand: Rand): BfState {
  if (s.over) return s;
  const p = tryMove(s.board, s.piece, 0, 1);
  return p ? { ...s, piece: p } : lockAndNext(s, rand);
}

export function softDrop(s: BfState, rand: Rand): BfState {
  if (s.over) return s;
  const p = tryMove(s.board, s.piece, 0, 1);
  return p ? { ...s, piece: p, score: s.score + 1 } : lockAndNext(s, rand);
}

export function ghost(s: BfState): Piece {
  let p = s.piece;
  for (let q = tryMove(s.board, p, 0, 1); q; q = tryMove(s.board, p, 0, 1)) p = q;
  return p;
}

export function hardDrop(s: BfState, rand: Rand): BfState {
  if (s.over) return s;
  const p = ghost(s);
  return lockAndNext({ ...s, piece: p, score: s.score + 2 * (p.y - s.piece.y) }, rand);
}

export const dropMs = (level: number) => Math.max(80, Math.round(800 * 0.85 ** (level - 1)));
