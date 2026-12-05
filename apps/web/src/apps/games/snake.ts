import type { Rand } from './common';

export type Dir = 'up' | 'down' | 'left' | 'right';
export interface Pt {
  x: number;
  y: number;
}
export interface SnakeState {
  w: number;
  h: number;
  /** Head first. */
  body: Pt[];
  dir: Dir;
  /** Turns not yet applied, one per tick, so a quick double tap is not lost. */
  queue: Dir[];
  /** Null once the snake fills the board. */
  food: Pt | null;
  score: number;
  over: boolean;
}

export const SNAKE_W = 24;
export const SNAKE_H = 18;

const VEC: Record<Dir, Pt> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
const OPPOSITE: Record<Dir, Dir> = { up: 'down', down: 'up', left: 'right', right: 'left' };

export function placeFood(w: number, h: number, body: Pt[], rand: Rand): Pt | null {
  const taken = new Set(body.map((p) => p.y * w + p.x));
  const free: number[] = [];
  for (let i = 0; i < w * h; i++) if (!taken.has(i)) free.push(i);
  if (free.length === 0) return null;
  const i = free[Math.floor(rand() * free.length)]!;
  return { x: i % w, y: Math.floor(i / w) };
}

export function newSnake(rand: Rand, w = SNAKE_W, h = SNAKE_H): SnakeState {
  const x = Math.floor(w / 3);
  const y = Math.floor(h / 2);
  const body = [
    { x, y },
    { x: x - 1, y },
    { x: x - 2, y },
  ];
  return {
    w,
    h,
    body,
    dir: 'right',
    queue: [],
    food: placeFood(w, h, body, rand),
    score: 0,
    over: false,
  };
}

export function turn(s: SnakeState, d: Dir): SnakeState {
  const last = s.queue[s.queue.length - 1] ?? s.dir;
  if (s.over || d === last || d === OPPOSITE[last] || s.queue.length >= 2) return s;
  return { ...s, queue: [...s.queue, d] };
}

export function tick(s: SnakeState, rand: Rand): SnakeState {
  if (s.over) return s;
  const [next, ...queue] = s.queue;
  const dir = next ?? s.dir;
  const head = s.body[0]!;
  const nh = { x: head.x + VEC[dir].x, y: head.y + VEC[dir].y };
  const eats = s.food !== null && nh.x === s.food.x && nh.y === s.food.y;
  // The tail moves out of the way this tick unless the snake grows.
  const rest = eats ? s.body : s.body.slice(0, -1);
  const hit =
    nh.x < 0 ||
    nh.y < 0 ||
    nh.x >= s.w ||
    nh.y >= s.h ||
    rest.some((p) => p.x === nh.x && p.y === nh.y);
  if (hit) return { ...s, dir, queue, over: true };
  const body = [nh, ...rest];
  if (!eats) return { ...s, body, dir, queue };
  const food = placeFood(s.w, s.h, body, rand);
  return { ...s, body, dir, queue, food, score: s.score + 1, over: food === null };
}

/** Milliseconds per step: a little faster with every food. */
export const tickMs = (score: number) => Math.max(65, 150 - score * 3);
