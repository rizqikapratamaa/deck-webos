import { useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Play } from 'lucide-react';
import type { AppProps } from '../types';
import { loadBest, recordScore } from './common';
import { newSnake, tick, tickMs, turn, type Dir } from './snake';
import {
  fit,
  Overlay,
  PauseButton,
  tok,
  useAborted,
  useCanvas,
  useKeys,
  useLoop,
  usePause,
} from './shared';
import styles from './Games.module.css';

const KEYS: Record<string, Dir> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  s: 'down',
  a: 'left',
  d: 'right',
};

export default function SnakeGame({ active, mobile, signal }: AppProps) {
  const aborted = useAborted(signal);
  const [paused, setPaused] = usePause(active);
  const [initial] = useState(() => newSnake(Math.random));
  const st = useRef(initial);
  const acc = useRef(0);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const [score, setScore] = useState(0);
  const [over, setOver] = useState(false);
  const [started, setStarted] = useState(false);
  const [best, setBest] = useState(() => loadBest().snake ?? 0);

  const [canvasRef, paint] = useCanvas((ctx, w, h, css) => {
    const s = st.current;
    const { s: k, ox, oy } = fit(w, h, s.w, s.h);
    ctx.translate(ox, oy);
    ctx.scale(k, k);
    ctx.fillStyle = tok(css, '--c-surface-2');
    ctx.beginPath();
    ctx.roundRect(0, 0, s.w, s.h, 0.5);
    ctx.fill();
    if (s.food) {
      ctx.fillStyle = tok(css, '--c-danger');
      ctx.beginPath();
      ctx.arc(s.food.x + 0.5, s.food.y + 0.5, 0.34, 0, Math.PI * 2);
      ctx.fill();
    }
    const body = tok(css, '--c-accent');
    s.body.forEach((p, i) => {
      ctx.fillStyle = i === 0 ? tok(css, '--c-text') : body;
      ctx.beginPath();
      ctx.roundRect(p.x + 0.08, p.y + 0.08, 0.84, 0.84, 0.3);
      ctx.fill();
    });
  });

  const running = started && !paused && !over && !aborted;
  useLoop(running, (dt) => {
    let s = st.current;
    acc.current += dt * 1000;
    while (!s.over && acc.current >= tickMs(s.score)) {
      acc.current -= tickMs(s.score);
      s = tick(s, Math.random);
    }
    st.current = s;
    setScore(s.score);
    if (s.over) {
      setOver(true);
      if (recordScore('snake', s.score)) setBest(s.score);
    }
    paint();
  });

  const steer = (d: Dir) => {
    if (paused || over) return;
    st.current = turn(st.current, d);
    setStarted(true);
  };

  const restart = () => {
    st.current = newSnake(Math.random);
    acc.current = 0;
    setScore(0);
    setOver(false);
    setStarted(false);
    paint();
  };

  useKeys(active && !aborted, (key, down) => {
    const d = KEYS[key.length === 1 ? key.toLowerCase() : key];
    if (d) {
      if (down) steer(d);
      return true;
    }
    if (key === 'p' || key === 'P') {
      if (down && !over) setPaused((p) => !p);
      return true;
    }
    return false;
  });

  const pad = (d: Dir, label: string, Icon: typeof ArrowUp) => (
    <button
      type="button"
      className={`btn ${styles[d]}`}
      aria-label={label}
      onClick={() => steer(d)}
    >
      <Icon size={20} />
    </button>
  );

  return (
    <div className={styles.game} data-testid="game-snake">
      <div className={styles.bar}>
        <span aria-live="polite">Score {score}</span>
        <span className={styles.muted}>Best {best}</span>
        <span className={styles.spacer} />
        <PauseButton onPause={() => setPaused(true)} disabled={paused || over} />
      </div>
      <div className={styles.stage}>
        <canvas
          ref={canvasRef}
          className={styles.canvas}
          role="img"
          aria-label={`Snake board, score ${score}`}
          onPointerDown={(e) => (swipe.current = { x: e.clientX, y: e.clientY })}
          onPointerUp={(e) => {
            const from = swipe.current;
            swipe.current = null;
            if (!from) return;
            const dx = e.clientX - from.x;
            const dy = e.clientY - from.y;
            if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
            if (Math.abs(dx) > Math.abs(dy)) steer(dx > 0 ? 'right' : 'left');
            else steer(dy > 0 ? 'down' : 'up');
          }}
        />
        {!started && !over && !paused && (
          <p className={styles.hint}>
            {mobile ? 'Swipe or use the pad to start' : 'Press an arrow key or WASD to start'}
          </p>
        )}
        {paused && !over && (
          <Overlay title="Paused">
            <button type="button" className="btn btn-primary" onClick={() => setPaused(false)}>
              <Play size={14} /> Resume
            </button>
          </Overlay>
        )}
        {over && (
          <Overlay title={`Game over · ${score}`}>
            <button type="button" className="btn btn-primary" onClick={restart}>
              Play again
            </button>
          </Overlay>
        )}
      </div>
      {mobile && (
        <div className={styles.dpad}>
          {pad('up', 'Up', ArrowUp)}
          {pad('left', 'Left', ArrowLeft)}
          {pad('right', 'Right', ArrowRight)}
          {pad('down', 'Down', ArrowDown)}
        </div>
      )}
    </div>
  );
}
