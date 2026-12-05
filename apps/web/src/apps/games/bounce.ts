export const BW = 480;
export const BH = 360;
export const PADDLE_Y = BH - 28;
export const PADDLE_H = 10;
export const PADDLE_W = 72;
export const BALL_R = 6;
export const BASE_SPEED = 280;
/** Largest angle from vertical off the paddle's edge. */
export const MAX_ANGLE = Math.PI / 3;

const BRICK_COLS = 10;
const MARGIN = 12;
const GAP = 4;
const BRICK_H = 16;
const BRICK_TOP = 40;
const BRICK_W = (BW - 2 * MARGIN - (BRICK_COLS - 1) * GAP) / BRICK_COLS;

/** '1' = one hit, '2' = two hits, '.' = empty. */
export const LEVELS: string[][] = [
  ['1111111111', '1111111111', '1111111111', '1111111111'],
  [
    '....11....',
    '...1221...',
    '..122221..',
    '.12222221.',
    '..122221..',
    '...1221...',
    '....11....',
  ],
  ['22.2222.22', '21.1111.12', '21.1..1.12', '21.1..1.12', '2222..2222'],
];

export interface Brick {
  x: number;
  y: number;
  w: number;
  h: number;
  hp: number;
  /** Starting hit points, for colour. */
  max: number;
}
export interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
}
export interface BounceState {
  /** Levels cleared so far; the layout is LEVELS[level % LEVELS.length]. */
  level: number;
  lives: number;
  score: number;
  /** Paddle centre x. */
  paddle: number;
  ball: Ball;
  /** Ball rests on the paddle until launched. */
  stuck: boolean;
  bricks: Brick[];
  over: boolean;
}

export function bricksFor(level: number): Brick[] {
  const out: Brick[] = [];
  LEVELS[level % LEVELS.length]!.forEach((row, r) =>
    [...row].forEach((ch, c) => {
      const hp = Number(ch);
      if (hp > 0)
        out.push({
          x: MARGIN + c * (BRICK_W + GAP),
          y: BRICK_TOP + r * (BRICK_H + GAP),
          w: BRICK_W,
          h: BRICK_H,
          hp,
          max: hp,
        });
    }),
  );
  return out;
}

const restingBall = (paddle: number): Ball => ({ x: paddle, y: PADDLE_Y - BALL_R, vx: 0, vy: 0 });

export function newBounce(level = 0, lives = 3, score = 0): BounceState {
  return {
    level,
    lives,
    score,
    paddle: BW / 2,
    ball: restingBall(BW / 2),
    stuck: true,
    bricks: bricksFor(level),
    over: false,
  };
}

export const speedFor = (level: number) => BASE_SPEED * (1 + 0.1 * level);

/** Velocity off the paddle: `offset` is -1 (left edge) to 1 (right edge). */
export function paddleBounce(offset: number, speed: number): { vx: number; vy: number } {
  const a = Math.max(-1, Math.min(1, offset)) * MAX_ANGLE;
  return { vx: speed * Math.sin(a), vy: -speed * Math.cos(a) };
}

export function movePaddle(s: BounceState, x: number): BounceState {
  const paddle = Math.max(PADDLE_W / 2, Math.min(BW - PADDLE_W / 2, x));
  return { ...s, paddle, ball: s.stuck ? restingBall(paddle) : s.ball };
}

export function launch(s: BounceState): BounceState {
  if (!s.stuck || s.over) return s;
  // Tilted so the first shot does not bounce straight up and down.
  return { ...s, stuck: false, ball: { ...s.ball, ...paddleBounce(0.25, speedFor(s.level)) } };
}

/** Which axis to reflect on if the ball overlaps the brick, else null. */
export function hitBrick(ball: Ball, b: Brick): 'x' | 'y' | null {
  const cx = Math.max(b.x, Math.min(ball.x, b.x + b.w));
  const cy = Math.max(b.y, Math.min(ball.y, b.y + b.h));
  if ((ball.x - cx) ** 2 + (ball.y - cy) ** 2 > BALL_R ** 2) return null;
  const penX = Math.min(ball.x + BALL_R - b.x, b.x + b.w - (ball.x - BALL_R));
  const penY = Math.min(ball.y + BALL_R - b.y, b.y + b.h - (ball.y - BALL_R));
  return penX < penY ? 'x' : 'y';
}

export function step(s: BounceState, dt: number): BounceState {
  if (s.over || s.stuck) return s;
  const speed = Math.hypot(s.ball.vx, s.ball.vy);
  // Sub-steps of at most half a radius so the ball cannot tunnel through a brick.
  const n = Math.max(1, Math.ceil((speed * dt) / (BALL_R / 2)));
  const h = dt / n;
  const ball = { ...s.ball };
  let bricks = s.bricks;
  let score = s.score;
  for (let i = 0; i < n; i++) {
    ball.x += ball.vx * h;
    ball.y += ball.vy * h;
    if (ball.x < BALL_R) [ball.x, ball.vx] = [BALL_R, Math.abs(ball.vx)];
    if (ball.x > BW - BALL_R) [ball.x, ball.vx] = [BW - BALL_R, -Math.abs(ball.vx)];
    if (ball.y < BALL_R) [ball.y, ball.vy] = [BALL_R, Math.abs(ball.vy)];
    if (
      ball.vy > 0 &&
      ball.y + BALL_R >= PADDLE_Y &&
      ball.y - BALL_R <= PADDLE_Y + PADDLE_H &&
      Math.abs(ball.x - s.paddle) <= PADDLE_W / 2 + BALL_R
    ) {
      Object.assign(ball, paddleBounce((ball.x - s.paddle) / (PADDLE_W / 2), speed));
      ball.y = PADDLE_Y - BALL_R;
    }
    for (let j = 0; j < bricks.length; j++) {
      const b = bricks[j]!;
      const axis = hitBrick(ball, b);
      if (!axis) continue;
      if (axis === 'x') ball.vx = Math.abs(ball.vx) * (ball.x < b.x + b.w / 2 ? -1 : 1);
      else ball.vy = Math.abs(ball.vy) * (ball.y < b.y + b.h / 2 ? -1 : 1);
      bricks =
        b.hp > 1
          ? bricks.map((x, k) => (k === j ? { ...x, hp: x.hp - 1 } : x))
          : bricks.filter((_, k) => k !== j);
      score += 10;
      break;
    }
    if (ball.y - BALL_R > BH) {
      const lives = s.lives - 1;
      return {
        ...s,
        bricks,
        score,
        lives,
        stuck: true,
        ball: restingBall(s.paddle),
        over: lives <= 0,
      };
    }
  }
  if (bricks.length === 0) return movePaddle(newBounce(s.level + 1, s.lives, score), s.paddle);
  return { ...s, ball, bricks, score };
}
