import { useEffect, useMemo, useRef, useState } from 'react';
import { Delete, Play } from 'lucide-react';
import type { AppProps } from '../types';
import { DIFFICULTIES, formatTime, loadBest, recordTime, type Difficulty } from './common';
import { conflicts, generate, isPeer, isSolved, type Grid } from './sudoku';
import { Overlay, PauseButton, useAborted, useKeys, usePause } from './shared';
import styles from './Games.module.css';

interface Game {
  diff: Difficulty;
  puzzle: Grid;
  grid: Grid;
}

const newGame = (diff: Difficulty): Game => {
  const { puzzle } = generate(diff, Math.random);
  return { diff, puzzle, grid: [...puzzle] };
};

const LABEL: Record<Difficulty, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const MOVES: Record<string, number> = { ArrowUp: -9, ArrowDown: 9, ArrowLeft: -1, ArrowRight: 1 };

export default function SudokuGame({ active, signal }: AppProps) {
  const aborted = useAborted(signal);
  const [paused, setPaused] = usePause(active);
  const [game, setGame] = useState(() => newGame('easy'));
  const [sel, setSel] = useState<number | null>(null);
  const [secs, setSecs] = useState(0);
  const [best, setBest] = useState(() => loadBest().sudoku ?? {});
  const gridRef = useRef<HTMLDivElement>(null);

  const conf = useMemo(() => conflicts(game.grid), [game.grid]);
  const solved = useMemo(() => isSolved(game.grid), [game.grid]);
  const left = game.grid.filter((v) => v === 0).length;
  const running = !paused && !solved && !aborted;

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [running]);

  const start = (diff: Difficulty) => {
    setGame(newGame(diff));
    setSel(null);
    setSecs(0);
    setPaused(false);
  };

  const put = (v: number) => {
    if (sel === null || paused || solved || game.puzzle[sel]) return;
    const grid = [...game.grid];
    grid[sel] = v;
    setGame({ ...game, grid });
    if (isSolved(grid) && recordTime(game.diff, secs))
      setBest((b) => ({ ...b, [game.diff]: secs }));
  };

  const select = (i: number) => {
    setSel(i);
    (gridRef.current?.children[i] as HTMLElement | undefined)?.focus();
  };

  useKeys(active && !aborted, (key, down) => {
    if (/^[1-9]$/.test(key)) {
      if (down) put(Number(key));
      return true;
    }
    if (key === 'Backspace' || key === 'Delete' || key === '0') {
      if (down) put(0);
      return true;
    }
    const d = MOVES[key];
    if (d !== undefined) {
      if (down && !paused) {
        const i = sel ?? 0;
        const n = i + d;
        // Left/right stay inside the row; up/down stay inside the grid.
        if (n >= 0 && n < 81 && (Math.abs(d) === 9 || Math.floor(n / 9) === Math.floor(i / 9)))
          select(sel === null ? 0 : n);
      }
      return true;
    }
    if (key === 'p' || key === 'P') {
      if (down && !solved) setPaused((p) => !p);
      return true;
    }
    return false;
  });

  const selVal = sel === null ? 0 : game.grid[sel]!;
  const bestTime = best[game.diff];

  return (
    <div className={styles.game} data-testid="game-sudoku">
      <div className={styles.bar}>
        <div className={styles.segmented} role="group" aria-label="Difficulty">
          {DIFFICULTIES.map((d) => (
            <button
              key={d}
              type="button"
              className="btn btn-ghost"
              aria-pressed={game.diff === d}
              onClick={() => start(d)}
            >
              {LABEL[d]}
            </button>
          ))}
        </div>
        <span role="timer" aria-label="Time">
          {formatTime(secs)}
        </span>
        <span className={styles.muted}>
          Best {bestTime === undefined ? '–' : formatTime(bestTime)}
        </span>
        <span className={styles.spacer} />
        <span aria-live="polite">{solved ? 'Solved' : `${left} left`}</span>
        <PauseButton onPause={() => setPaused(true)} disabled={paused || solved} />
      </div>
      <div className={`${styles.stage} ${styles.sudokuStage}`}>
        <div className={styles.sudoku} ref={gridRef} role="group" aria-label="Sudoku grid">
          {game.grid.map((v, i) => {
            const r = Math.floor(i / 9);
            const c = i % 9;
            const given = game.puzzle[i] !== 0;
            const cls = [
              styles.cell,
              given && styles.given,
              sel === i && styles.selected,
              sel !== null && sel !== i && isPeer(i, sel) && styles.peer,
              sel !== i && v !== 0 && v === selVal && styles.same,
              conf[i] && styles.conflict,
              c % 3 === 2 && c < 8 && styles.boxR,
              r % 3 === 2 && r < 8 && styles.boxB,
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <button
                key={i}
                type="button"
                className={cls}
                tabIndex={i === (sel ?? 0) ? 0 : -1}
                aria-label={`Row ${r + 1} column ${c + 1}, ${v || 'empty'}${given ? ', given' : ''}${conf[i] ? ', conflict' : ''}`}
                onClick={() => setSel(i)}
              >
                {v || ''}
              </button>
            );
          })}
        </div>
        {paused && !solved && (
          <Overlay title="Paused">
            <button type="button" className="btn btn-primary" onClick={() => setPaused(false)}>
              <Play size={14} /> Resume
            </button>
          </Overlay>
        )}
        {solved && (
          <Overlay title={`Solved in ${formatTime(secs)}`}>
            <button type="button" className="btn btn-primary" onClick={() => start(game.diff)}>
              New puzzle
            </button>
          </Overlay>
        )}
      </div>
      <div className={styles.numpad} role="group" aria-label="Number pad">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
          <button key={n} type="button" className="btn" onClick={() => put(n)}>
            {n}
          </button>
        ))}
        <button type="button" className="btn" aria-label="Erase" onClick={() => put(0)}>
          <Delete size={16} />
        </button>
      </div>
    </div>
  );
}
