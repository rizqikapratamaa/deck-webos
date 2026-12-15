import { create } from 'zustand';
import {
  fromPersisted,
  initialState,
  reducer,
  toPersisted,
  type AppId,
  type OpenArgs,
  type WmAction,
  type WmState,
} from './reducer';

const KEY = 'deck.wm.v1';
export const KNOWN_APPS: readonly AppId[] = [
  'files',
  'viewer',
  'media',
  'editor',
  'terminal',
  'monitor',
  'audit',
  'settings',
  'games',
  'docker',
  'cleanup',
  'screen',
  'hermes',
  'vscode',
];

interface WmStore extends WmState {
  dispatch(a: WmAction): void;
  hydrate(viewport: { w: number; h: number }): void;
}

export const useWm = create<WmStore>((set, get) => ({
  ...initialState(),
  dispatch(a) {
    const { dispatch, hydrate, ...state } = get();
    void dispatch;
    void hydrate;
    const next = reducer(state, a);
    if (next !== state) set(next);
  },
  hydrate(viewport) {
    let raw: unknown;
    try {
      raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    } catch {
      raw = null;
    }
    set(fromPersisted(raw, viewport, KNOWN_APPS));
  },
}));

let timer: ReturnType<typeof setTimeout> | null = null;
useWm.subscribe((s) => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(toPersisted(s)));
    } catch {
      /* storage full or disabled */
    }
  }, 300);
});

/** Close guards: return false to keep the window open (the app then asks and calls wm.close). */
const closeGuards = new Map<string, () => boolean>();

/** Imperative helpers for components and apps. */
export const wm = {
  open: (a: OpenArgs) => useWm.getState().dispatch({ type: 'open', ...a }),
  /** Closes unconditionally (apps call this after their own confirmation). */
  close: (id: string) => {
    closeGuards.delete(id);
    useWm.getState().dispatch({ type: 'close', id });
  },
  /** What the shell's close buttons call: asks the window's guard first. */
  requestClose: (id: string) => {
    if (closeGuards.get(id)?.() === false) return;
    wm.close(id);
  },
  setCloseGuard: (id: string, guard: (() => boolean) | null) => {
    if (guard) closeGuards.set(id, guard);
    else closeGuards.delete(id);
  },
  focus: (id: string) => useWm.getState().dispatch({ type: 'focus', id }),
  minimize: (id: string) => useWm.getState().dispatch({ type: 'minimize', id }),
  toggleMaximize: (id: string) => useWm.getState().dispatch({ type: 'toggleMaximize', id }),
  setTitle: (id: string, title: string) =>
    useWm.getState().dispatch({ type: 'setTitle', id, title }),
  setProps: (id: string, props: Record<string, unknown>) =>
    useWm.getState().dispatch({ type: 'setProps', id, props }),
  focused: () => {
    const s = useWm.getState();
    return s.windows.find((w) => w.id === s.focusedId) ?? null;
  },
  /** Forget the saved layout (used on lock so the next person sees an empty desktop). */
  clearSaved: () => localStorage.removeItem(KEY),
};
