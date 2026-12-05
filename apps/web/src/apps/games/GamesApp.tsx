import { useId, useState, type ComponentType } from 'react';
import { ArrowLeft, Blocks, CircleDot, Grid3x3, Worm, type LucideIcon } from 'lucide-react';
import type { AppProps } from '../types';
import { DIFFICULTIES, formatTime, isGameId, loadBest, type Best, type GameId } from './common';
import SnakeGame from './SnakeGame';
import SudokuGame from './SudokuGame';
import BounceGame from './BounceGame';
import BlockfallGame from './BlockfallGame';
import styles from './Games.module.css';

interface GameDef {
  id: GameId;
  name: string;
  description: string;
  icon: LucideIcon;
  component: ComponentType<AppProps>;
}

const GAMES: GameDef[] = [
  {
    id: 'snake',
    name: 'Snake',
    description: 'Eat, grow longer, and keep clear of the walls and your own tail.',
    icon: Worm,
    component: SnakeGame,
  },
  {
    id: 'sudoku',
    name: 'Sudoku',
    description: 'Fill the 9×9 grid so every row, column and box holds 1 to 9.',
    icon: Grid3x3,
    component: SudokuGame,
  },
  {
    id: 'bounce',
    name: 'Bounce',
    description: 'Keep the ball in play and break every brick in the wall.',
    icon: CircleDot,
    component: BounceGame,
  },
  {
    id: 'blockfall',
    name: 'Blockfall',
    description: 'Fit falling blocks together and clear full rows.',
    icon: Blocks,
    component: BlockfallGame,
  },
];

function bestText(id: GameId, best: Best): string {
  if (id !== 'sudoku') return best[id] ? `Best ${best[id]}` : 'No best yet';
  const times = DIFFICULTIES.flatMap((d) => {
    const t = best.sudoku?.[d];
    return t === undefined ? [] : [`${d[0]!.toUpperCase()}${d.slice(1)} ${formatTime(t)}`];
  });
  return times.length ? `Best ${times.join(' · ')}` : 'No best yet';
}

/** Small offline games. Rules live in pure modules next to this file. */
export default function GamesApp(props: AppProps) {
  const requested = props.win.props?.game;
  const [open, setOpen] = useState<GameId | null>(isGameId(requested) ? requested : null);
  const [best, setBest] = useState(loadBest);
  const uid = useId();
  const root = `${styles.root} ${props.mobile ? styles.mobile : ''}`;
  const game = GAMES.find((g) => g.id === open);

  if (game) {
    const Game = game.component;
    return (
      <div className={root}>
        <div className={styles.top}>
          <button
            type="button"
            className="btn btn-ghost"
            aria-label="Back to games"
            onClick={() => {
              setBest(loadBest());
              setOpen(null);
            }}
          >
            <ArrowLeft size={16} /> Games
          </button>
          <h2 className={styles.title}>{game.name}</h2>
        </div>
        <Game key={game.id} {...props} />
      </div>
    );
  }

  return (
    <div className={root}>
      <ul className={styles.launcher}>
        {GAMES.map(({ id, name, description, icon: Icon }) => (
          <li key={id}>
            <button
              type="button"
              className={styles.card}
              aria-label={`Play ${name}`}
              aria-describedby={`${uid}-${id}`}
              onClick={() => setOpen(id)}
            >
              <span className={styles.cardIcon}>
                <Icon size={28} />
              </span>
              <span className={styles.cardName}>{name}</span>
              <span id={`${uid}-${id}`} className={styles.cardDesc}>
                {description}
              </span>
              <span className={styles.cardBest}>{bestText(id, best)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
