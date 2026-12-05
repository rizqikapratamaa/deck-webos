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

/** Imperative helpers for components and apps. */
export const wm = {
  open: (a: OpenArgs) => useWm.getState().dispatch({ type: 'open', ...a }),
  close: (id: string) => useWm.getState().dispatch({ type: 'close', id }),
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
