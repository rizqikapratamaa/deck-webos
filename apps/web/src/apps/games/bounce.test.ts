import { describe, expect, it } from 'vitest';
import {
  BALL_R,
  hitBrick,
  launch,
  MAX_ANGLE,
  newBounce,
  PADDLE_Y,
  paddleBounce,
  step,
  type Brick,
} from './bounce';

describe('bounce', () => {
  it('angles the ball by where it hits the paddle', () => {
    const mid = paddleBounce(0, 100);
    expect(mid.vx).toBeCloseTo(0);
    expect(mid.vy).toBeCloseTo(-100);
    const right = paddleBounce(1, 100);
    expect(right.vx).toBeCloseTo(100 * Math.sin(MAX_ANGLE));
    expect(right.vy).toBeLessThan(0);
    expect(paddleBounce(-5, 100).vx).toBeCloseTo(-100 * Math.sin(MAX_ANGLE));
    expect(Math.hypot(right.vx, right.vy)).toBeCloseTo(100);
  });

  it('picks the reflection axis from the side the ball hits', () => {
    const b: Brick = { x: 100, y: 100, w: 40, h: 16, hp: 1, max: 1 };
    expect(hitBrick({ x: 120, y: 100 + 16 + BALL_R - 1, vx: 0, vy: -1 }, b)).toBe('y');
    expect(hitBrick({ x: 100 - BALL_R + 1, y: 108, vx: 1, vy: 0 }, b)).toBe('x');
    expect(hitBrick({ x: 120, y: 200, vx: 0, vy: -1 }, b)).toBeNull();
  });

  it('breaks a brick, scores and reflects', () => {
    const s = newBounce();
    const [b, other] = s.bricks as [Brick, Brick];
    const n = step(
      {
        ...s,
        stuck: false,
        bricks: [b, other],
        ball: { x: b.x + b.w / 2, y: b.y + b.h + BALL_R + 1, vx: 0, vy: -200 },
      },
      0.02,
    );
    expect(n.bricks).toEqual([other]);
    expect(n.score).toBe(10);
    expect(n.ball.vy).toBeGreaterThan(0);
  });

  it('loses a life when the ball falls past the paddle', () => {
    const s = launch(newBounce());
    const n = step({ ...s, ball: { x: 10, y: PADDLE_Y + 40, vx: 0, vy: 300 } }, 0.05);
    expect(n.lives).toBe(2);
    expect(n.stuck).toBe(true);
  });
});
