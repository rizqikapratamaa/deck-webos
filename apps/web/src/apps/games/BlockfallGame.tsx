import { useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ChevronsDown, Play, RotateCw } from 'lucide-react';
import type { AppProps } from '../types';
import { loadBest, recordScore } from './common';
import {
  cells,
  COLS,
  dropMs,
  ghost,
  gravity,
  hardDrop,
  move,
  newBlockfall,
  rotate,
  ROWS,
  SHAPES,
  softDrop,
  type BfState,
} from './blockfall';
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

/** Piece colours come from theme tokens so both themes stay legible. */
const PIECE_TOKENS = [
  '--c-accent',
  '--c-warn',
  '--c-danger',
  '--c-ok',
  '--c-text-muted',
  '--c-focus',
  '--c-text',
];
const SIDE_X = COLS + 1;
const LW = COLS + 5.5;

export default function BlockfallGame({ active, mobile, signal }: AppProps) {
  const aborted = useAborted(signal);
  const [paused, setPaused] = usePause(active);
  const [initial] = useState(() => newBlockfall(Math.random));
  const st = useRef(initial);
  const acc = useRef(0);
  const [hud, setHud] = useState({ score: 0, lines: 0, level: 1 });
  const [over, setOver] = useState(false);
  const [best, setBest] = useState(() => loadBest().blockfall ?? 0);

  const [canvasRef, paint] = useCanvas((ctx, w, h, css) => {
    const s = st.current;
    const { s: k, ox, oy } = fit(w, h, LW, ROWS);
    ctx.translate(ox, oy);
    ctx.scale(k, k);
    const colours = PIECE_TOKENS.map((t) => tok(css, t));
    const cell = (x: number, y: number) => {
      ctx.beginPath();
      ctx.roundRect(x + 0.06, y + 0.06, 0.88, 0.88, 0.22);
    };
    ctx.fillStyle = tok(css, '--c-surface-2');
    ctx.beginPath();
    ctx.roundRect(-0.15, -0.15, COLS + 0.3, ROWS + 0.3, 0.4);
    ctx.fill();
    const slot = tok(css, '--c-surface-3');
    s.board.forEach((v, i) => {
      ctx.fillStyle = v ? colours[v - 1]! : slot;
      cell(i % COLS, Math.floor(i / COLS));
      ctx.fill();
    });
    if (!s.over) {
      ctx.strokeStyle = colours[s.piece.kind]!;
      ctx.lineWidth = 0.08;
      for (const c of cells(ghost(s))) {
        cell(c.x, c.y);
        ctx.stroke();
      }
      ctx.fillStyle = colours[s.piece.kind]!;
      for (const c of cells(s.piece)) {
        cell(c.x, c.y);
        ctx.fill();
      }
    }
    ctx.fillStyle = tok(css, '--c-surface-2');
    ctx.beginPath();
    ctx.roundRect(SIDE_X, 1.2, 4.5, 4.5, 0.4);
    ctx.fill();
    const shape = SHAPES[s.next]![0]!;
    const xs = shape.map((c) => c.x);
    const ys = shape.map((c) => c.y);
    const dx = SIDE_X + (4.5 - (Math.max(...xs) - Math.min(...xs) + 1)) / 2 - Math.min(...xs);
    const dy = 1.2 + (4.5 - (Math.max(...ys) - Math.min(...ys) + 1)) / 2 - Math.min(...ys);
    ctx.fillStyle = colours[s.next]!;
    for (const c of shape) {
      cell(c.x + dx, c.y + dy);
      ctx.fill();
    }
    // Text is drawn unscaled: fractional font sizes render poorly.
    ctx.scale(1 / k, 1 / k);
    ctx.fillStyle = tok(css, '--c-text-muted');
    ctx.font = `${Math.max(9, Math.round(k * 0.7))}px ${tok(css, '--font-ui')}`;
    ctx.fillText('Next', SIDE_X * k, 0.9 * k);
  });

  const sync = () => {
    const s = st.current;
    setHud((h) =>
      h.score === s.score && h.lines === s.lines && h.level === s.level
        ? h
        : { score: s.score, lines: s.lines, level: s.level },
    );
    if (s.over) {
      setOver(true);
      if (recordScore('blockfall', s.score)) setBest(s.score);
    }
    paint();
  };

  const running = !paused && !over && !aborted;
  useLoop(running, (dt) => {
    let s = st.current;
    acc.current += dt * 1000;
    while (!s.over && acc.current >= dropMs(s.level)) {
      acc.current -= dropMs(s.level);
      s = gravity(s, Math.random);
    }
    st.current = s;
    sync();
  });

  const act = (f: (s: BfState) => BfState) => {
    if (paused || over) return;
    st.current = f(st.current);
    sync();
  };
  const left = () => act((s) => move(s, -1));
  const right = () => act((s) => move(s, 1));
  const spin = () => act((s) => rotate(s, 1));
  const soft = () => {
    acc.current = 0;
    act((s) => softDrop(s, Math.random));
  };
  const hard = () => {
    acc.current = 0;
    act((s) => hardDrop(s, Math.random));
  };

  const restart = () => {
    st.current = newBlockfall(Math.random);
    acc.current = 0;
    setOver(false);
    sync();
  };

  const KEYS: Record<string, () => void> = {
    ArrowLeft: left,
    ArrowRight: right,
    ArrowDown: soft,
    ArrowUp: spin,
    x: spin,
    z: () => act((s) => rotate(s, -1)),
    ' ': hard,
    p: () => !over && setPaused((p) => !p),
  };
  useKeys(active && !aborted, (key, down) => {
    const f = KEYS[key.length === 1 ? key.toLowerCase() : key];
    if (!f) return false;
    if (down) f();
    return true;
  });

  const btn = (label: string, Icon: typeof ArrowLeft, onClick: () => void) => (
    <button type="button" className="btn" aria-label={label} onClick={onClick}>
      <Icon size={20} />
    </button>
  );

  return (
    <div className={styles.game} data-testid="game-blockfall">
      <div className={styles.bar}>
        <span aria-live="polite">
          Score {hud.score} · Lines {hud.lines} · Level {hud.level}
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
          aria-label={`Blockfall board, score ${hud.score}, level ${hud.level}`}
        />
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
      {mobile && (
        <div className={styles.controls}>
          {btn('Move left', ArrowLeft, left)}
          {btn('Rotate', RotateCw, spin)}
          {btn('Move right', ArrowRight, right)}
          {btn('Soft drop', ArrowDown, soft)}
          {btn('Hard drop', ChevronsDown, hard)}
        </div>
      )}
    </div>
  );
}
