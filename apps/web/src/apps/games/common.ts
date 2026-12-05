export type Rand = () => number;

/** Small seeded PRNG so tests (and any replay) are deterministic. */
export function mulberry32(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: readonly T[], rand: Rand): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export const GAME_IDS = ['snake', 'sudoku', 'bounce', 'blockfall'] as const;
export type GameId = (typeof GAME_IDS)[number];
export const isGameId = (v: unknown): v is GameId =>
  typeof v === 'string' && (GAME_IDS as readonly string[]).includes(v);

export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export type ScoreGame = 'snake' | 'bounce' | 'blockfall';
export interface Best {
  snake?: number;
  bounce?: number;
  blockfall?: number;
  /** Seconds; lower is better. */
  sudoku?: Partial<Record<Difficulty, number>>;
}

export const BEST_KEY = 'deck.games.v1';

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);

/** Never throws: anything malformed reads as "no best yet". */
export function parseBest(raw: string | null): Best {
  let v: unknown;
  try {
    v = JSON.parse(raw ?? '{}');
  } catch {
    return {};
  }
  if (!v || typeof v !== 'object') return {};
  const o = v as Record<string, unknown>;
  const best: Best = {};
  for (const g of ['snake', 'bounce', 'blockfall'] as const) {
    const n = num(o[g]);
    if (n !== undefined) best[g] = n;
  }
  if (o.sudoku && typeof o.sudoku === 'object') {
    const s = o.sudoku as Record<string, unknown>;
    const sudoku: Partial<Record<Difficulty, number>> = {};
    for (const d of DIFFICULTIES) {
      const n = num(s[d]);
      if (n !== undefined) sudoku[d] = n;
    }
    best.sudoku = sudoku;
  }
  return best;
}

export function loadBest(): Best {
  try {
    return parseBest(localStorage.getItem(BEST_KEY));
  } catch {
    return {};
  }
}

function storeBest(b: Best) {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(b));
  } catch {
    // Storage blocked or full: best scores are a nicety, the game goes on.
  }
}

/** Saves `score` if it beats the stored best; returns true when it did. */
export function recordScore(game: ScoreGame, score: number): boolean {
  const b = loadBest();
  if (score <= (b[game] ?? 0)) return false;
  storeBest({ ...b, [game]: score });
  return true;
}

export function recordTime(d: Difficulty, secs: number): boolean {
  const b = loadBest();
  const prev = b.sudoku?.[d];
  if (prev !== undefined && secs >= prev) return false;
  storeBest({ ...b, sudoku: { ...b.sudoku, [d]: secs } });
  return true;
}

export const formatTime = (secs: number) =>
  `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
