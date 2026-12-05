import { create } from 'zustand';

/** App-internal file clipboard, shared by every Files window (not the system clipboard). */
export const useFileClipboard = create<{
  op: 'copy' | 'cut' | null;
  paths: string[];
  set(op: 'copy' | 'cut', paths: string[]): void;
  clear(): void;
}>((set) => ({
  op: null,
  paths: [],
  set: (op, paths) => set({ op, paths }),
  clear: () => set({ op: null, paths: [] }),
}));
