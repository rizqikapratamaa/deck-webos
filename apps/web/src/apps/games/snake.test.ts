import { describe, expect, it } from 'vitest';
import { newSnake, tick, turn, type SnakeState } from './snake';

const rand = () => 0;
const at = (over: Partial<SnakeState>): SnakeState => ({ ...newSnake(rand, 10, 10), ...over });

describe('snake', () => {
  it('moves one cell per tick in its direction', () => {
    const s = at({
      body: [
        { x: 3, y: 3 },
        { x: 2, y: 3 },
      ],
      food: { x: 9, y: 9 },
    });
    expect(tick(s, rand).body).toEqual([
      { x: 4, y: 3 },
      { x: 3, y: 3 },
    ]);
  });

  it('grows and scores when it eats', () => {
    const s = at({
      body: [
        { x: 3, y: 3 },
        { x: 2, y: 3 },
      ],
      food: { x: 4, y: 3 },
    });
    const n = tick(s, rand);
    expect(n.body).toHaveLength(3);
    expect(n.score).toBe(1);
    expect(n.food).not.toEqual({ x: 4, y: 3 });
  });

  it('ignores a turn straight back into itself', () => {
    const s = at({});
    expect(turn(s, 'left')).toBe(s);
    // Two quick turns that would add up to a reversal are each checked against the last one.
    const q = turn(turn(s, 'up'), 'left');
    expect(q.queue).toEqual(['up', 'left']);
    expect(turn(turn(s, 'up'), 'down').queue).toEqual(['up']);
  });

  it('dies on walls and on itself', () => {
    expect(tick(at({ body: [{ x: 9, y: 0 }], food: null }), rand).over).toBe(true);
    const loop = at({
      body: [
        { x: 2, y: 2 },
        { x: 3, y: 2 },
        { x: 3, y: 3 },
        { x: 2, y: 3 },
        { x: 1, y: 3 },
      ],
      dir: 'down',
      food: { x: 9, y: 9 },
    });
    expect(tick(loop, rand).over).toBe(true);
  });

  it('may move into the cell its tail is leaving', () => {
    const s = at({
      body: [
        { x: 2, y: 2 },
        { x: 3, y: 2 },
        { x: 3, y: 3 },
        { x: 2, y: 3 },
      ],
      dir: 'down',
      food: { x: 9, y: 9 },
    });
    expect(tick(s, rand).over).toBe(false);
  });
});
