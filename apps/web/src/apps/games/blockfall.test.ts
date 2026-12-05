import { describe, expect, it } from 'vitest';
import { mulberry32 } from './common';
import {
  cells,
  clearLines,
  collides,
  COLS,
  emptyBoard,
  hardDrop,
  newBlockfall,
  ROWS,
  spawn,
  takeFromBag,
  tryRotate,
  type Piece,
} from './blockfall';

describe('blockfall', () => {
  it('deals each of the seven pieces once per bag', () => {
    const rand = mulberry32(7);
    let bag: number[] = [];
    const seen: number[] = [];
    for (let i = 0; i < 14; i++) {
      const [k, rest] = takeFromBag(bag, rand);
      seen.push(k);
      bag = rest;
    }
    expect([...seen.slice(0, 7)].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect([...seen.slice(7)].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('rotates four times back to the start, every piece keeping four cells', () => {
    const board = emptyBoard();
    for (let k = 0; k < 7; k++) {
      let p: Piece = { ...spawn(k), y: 5 };
      const start = cells(p);
      for (let i = 0; i < 4; i++) {
        p = tryRotate(board, p, 1)!;
        expect(cells(p)).toHaveLength(4);
      }
      expect(cells(p)).toEqual(start);
    }
  });

  it('kicks off the wall when rotating against it', () => {
    const board = emptyBoard();
    // Vertical I flush against the left wall: rotating flat needs a kick to the right.
    const p: Piece = { kind: 0, rot: 1, x: -2, y: 5 };
    expect(collides(board, p)).toBe(false);
    const r = tryRotate(board, p, 1)!;
    expect(r).not.toBeNull();
    expect(cells(r).every((c) => c.x >= 0)).toBe(true);
  });

  it('detects walls, floor and filled cells', () => {
    const board = emptyBoard();
    expect(collides(board, { kind: 1, rot: 0, x: -1, y: 0 })).toBe(true);
    expect(collides(board, { kind: 1, rot: 0, x: COLS - 2, y: ROWS - 2 })).toBe(false);
    expect(collides(board, { kind: 1, rot: 0, x: 0, y: ROWS - 1 })).toBe(true);
    board[5 * COLS + 5] = 1;
    expect(collides(board, { kind: 1, rot: 0, x: 4, y: 4 })).toBe(true);
  });

  it('clears full rows and shifts the rest down', () => {
    const board = emptyBoard();
    for (let x = 0; x < COLS; x++) board[(ROWS - 1) * COLS + x] = 1;
    board[(ROWS - 2) * COLS + 3] = 2;
    const { board: b, cleared } = clearLines(board);
    expect(cleared).toBe(1);
    expect(b[(ROWS - 1) * COLS + 3]).toBe(2);
    expect(b.filter(Boolean)).toHaveLength(1);
  });

  it('scores a line clear on hard drop', () => {
    const s = newBlockfall(mulberry32(3));
    const board = emptyBoard();
    // Bottom row full except the two columns an O piece fills.
    for (let x = 0; x < COLS; x++) if (x !== 5 && x !== 6) board[(ROWS - 1) * COLS + x] = 3;
    const n = hardDrop({ ...s, board, piece: { kind: 1, rot: 0, x: 5, y: 0 } }, mulberry32(3));
    expect(n.lines).toBe(1);
    expect(n.score).toBe(2 * (ROWS - 2) + 100);
    expect(n.board.slice((ROWS - 1) * COLS).filter(Boolean)).toHaveLength(2);
  });
});
