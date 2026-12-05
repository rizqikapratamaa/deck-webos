import { create } from 'zustand';

export type ToastKind = 'info' | 'ok' | 'error';
export interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
}

interface ToastStore {
  toasts: Toast[];
  push(kind: ToastKind, text: string): void;
  dismiss(id: number): void;
}

let seq = 0;
export const useToasts = create<ToastStore>((set, get) => ({
  toasts: [],
  push(kind, text) {
    const id = ++seq;
    set({ toasts: [...get().toasts.slice(-4), { id, kind, text }] });
    setTimeout(() => get().dismiss(id), kind === 'error' ? 8000 : 4000);
  },
  dismiss(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
}));

export const toast = {
  info: (t: string) => useToasts.getState().push('info', t),
  ok: (t: string) => useToasts.getState().push('ok', t),
  error: (t: string) => useToasts.getState().push('error', t),
  /** Shows an error from anything thrown (ignores aborts). */
  fail(err: unknown) {
    if ((err as Error)?.name === 'AbortError') return;
    useToasts.getState().push('error', (err as Error)?.message ?? 'Something went wrong');
  },
};
