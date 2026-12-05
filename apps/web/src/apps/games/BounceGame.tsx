import { useRef, useState, type PointerEvent } from 'react';
import { Play } from 'lucide-react';
import type { AppProps } from '../types';
import { loadBest, recordScore } from './common';
import {
  BALL_R,
  BH,
  BW,
  launch,
  movePaddle,
  newBounce,
  PADDLE_H,
  PADDLE_W,
  PADDLE_Y,
  step,
} from './bounce';
import {
  fit,
  Overlay,
  PauseButton,
  tok,
  toField,
  useAborted,
  useCanvas,
  useKeys,
  useLoop,
  usePause,
} from './shared';
import styles from './Games.module.css';

const PADDLE_SPEED = 420;
const ROW_TOKENS = ['--c-accent', '--c-ok', '--c-warn', '--c-danger'];

export default function BounceGame({ active, mobile, signal }: AppProps) {
  const aborted = useAborted(signal);
  const [paused, setPaused] = usePause(active);
  const [initial] = useState(() => newBounce());
  const st = useRef(initial);
  const held = useRef({ left: false, right: false });
  const [hud, setHud] = useState({ score: 0, lives: 3, level: 0, stuck: true });
  const [over, setOver] = useState(false);
  const [best, setBest] = useState(() => loadBest().bounce ?? 0);

  const [canvasRef, paint] = useCanvas((ctx, w, h, css) => {
    const s = st.current;
    const { s: k, ox, oy } = fit(w, h, BW, BH);
    ctx.translate(ox, oy);
    ctx.scale(k, k);
    ctx.fillStyle = tok(css, '--c-surface-2');
    ctx.beginPath();
    ctx.roundRect(0, 0, BW, BH, 8);
    ctx.fill();
    const rowY = [...new Set(s.bricks.map((b) => b.y))].sort((a, b) => a - b);
    for (const b of s.bricks) {
      ctx.fillStyle = tok(css, ROW_TOKENS[rowY.indexOf(b.y) % ROW_TOKENS.length]!);
      ctx.globalAlpha = b.hp < b.max ? 0.55 : 1;
      ctx.beginPath();
      ctx.roundRect(b.x, b.y, b.w, b.h, 4);
      ctx.fill();
      if (b.max > 1) {
        ctx.strokeStyle = tok(css, '--c-text');
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = tok(css, '--c-text');
    ctx.beginPath();
    ctx.roundRect(s.paddle - PADDLE_W / 2, PADDLE_Y, PADDLE_W, PADDLE_H, PADDLE_H / 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(s.ball.x, s.ball.y, BALL_R, 0, Math.PI * 2);
    ctx.fill();
  });

  const sync = () => {
    const s = st.current;
    setHud((h) =>
      h.score === s.score && h.lives === s.lives && h.level === s.level && h.stuck === s.stuck
        ? h
        : { score: s.score, lives: s.lives, level: s.level, stuck: s.stuck },
    );
    if (s.over) {
      setOver(true);
      if (recordScore('bounce', s.score)) setBest(s.score);
    }
    paint();
  };

  const running = !paused && !over && !aborted;
  useLoop(running, (dt) => {
    const dir = Number(held.current.right) - Number(held.current.left);
    let s = st.current;
    if (dir) s = movePaddle(s, s.paddle + dir * PADDLE_SPEED * dt);
    st.current = step(s, dt);
    sync();
  });

  const restart = () => {
    st.current = newBounce();
    setOver(false);
    sync();
  };

  useKeys(active && !aborted, (key, down) => {
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      held.current[key === 'ArrowLeft' ? 'left' : 'right'] = down;
      return true;
    }
    if (key === ' ') {
      if (down && !paused) st.current = launch(st.current);
      return true;
    }
    if (key === 'p' || key === 'P') {
      if (down && !over) setPaused((p) => !p);
      return true;
    }
    return false;
  });

  const follow = (e: PointerEvent<HTMLCanvasElement>) => {
    if (paused || over) return;
    st.current = movePaddle(st.current, toField(e, e.currentTarget, BW, BH).x);
  };

  return (
    <div className={styles.game} data-testid="game-bounce">
      <div className={styles.bar}>
        <span aria-live="polite">
          Score {hud.score} · Lives {hud.lives} · Level {hud.level + 1}
        </span>
        <span className={styles.muted}>Best {best}</span>
        <span className={styles.spacer} />
        <PauseButton onPause={() => setPaused(true)} disabled={paused || over} />
      </div>
      <div className={styles.stage}>
        <canvas
          ref={canvasRef}
          className={styles.canvas}
          role="img"
          aria-label={`Bounce field, score ${hud.score}, ${hud.lives} lives left`}
          onPointerMove={follow}
          onPointerDown={(e) => {
            follow(e);
            if (!paused) st.current = launch(st.current);
          }}
        />
        {hud.stuck && !paused && !over && (
          <p className={styles.hint}>{mobile ? 'Tap to launch' : 'Space or click to launch'}</p>
        )}
        {paused && !over && (
          <Overlay title="Paused">
            <button type="button" className="btn btn-primary" onClick={() => setPaused(false)}>
              <Play size={14} /> Resume
            </button>
          </Overlay>
        )}
        {over && (
          <Overlay title={`Game over · ${hud.score}`}>
            <button type="button" className="btn btn-primary" onClick={restart}>
              Play again
            </button>
          </Overlay>
        )}
      </div>
    </div>
  );
}
