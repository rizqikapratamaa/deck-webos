import { create } from 'zustand';
import { joinPath } from '@deck/shared';
import { ApiError } from '../api/client';
import { uploadFile } from '../api/upload';
import { useAuth } from './auth';

/**
 * Upload queue (ADR-0006). Two uploads at a time; each can be cancelled. An upload that
 * needs sudo mode asks once and retries once (XHR bypasses the fetch client's retry).
 */
export type TransferStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export interface Transfer {
  id: number;
  name: string;
  dir: string;
  size: number;
  sent: number;
  status: TransferStatus;
  error: string | null;
}

interface Job {
  file: Blob;
  overwrite: boolean;
  ctrl: AbortController;
}

interface TransferStore {
  items: Transfer[];
  /** Bumped when an upload finishes; Files windows showing `lastDir` reload. */
  doneSeq: number;
  lastDir: string | null;
  enqueue(dir: string, files: { file: Blob; name: string; overwrite?: boolean }[]): void;
  cancel(id: number): void;
  clearFinished(): void;
}

const CONCURRENCY = 2;
const jobs = new Map<number, Job>();
let seq = 0;

export const useTransfers = create<TransferStore>((set, get) => {
  const patch = (id: number, p: Partial<Transfer>) =>
    set({ items: get().items.map((t) => (t.id === id ? { ...t, ...p } : t)) });

  const pump = () => {
    const running = get().items.filter((t) => t.status === 'running').length;
    const next = get().items.find((t) => t.status === 'queued');
    if (!next || running >= CONCURRENCY) return;
    void run(next);
    pump();
  };

  const run = async (t: Transfer) => {
    const job = jobs.get(t.id);
    if (!job) return;
    patch(t.id, { status: 'running' });
    const attempt = () =>
      uploadFile(t.dir, job.file, t.name, {
        overwrite: job.overwrite,
        signal: job.ctrl.signal,
        onProgress: (sent) => patch(t.id, { sent }),
      });
    try {
      try {
        await attempt();
      } catch (err) {
        if (!(err instanceof ApiError && err.body.sudoRequired)) throw err;
        if (!(await useAuth.getState().requestSudo()))
          throw new Error('Sudo mode is needed to upload here.', { cause: err });
        await attempt();
      }
      patch(t.id, { status: 'done', sent: t.size });
      set({ doneSeq: get().doneSeq + 1, lastDir: t.dir });
    } catch (err) {
      const cancelled = (err as Error).name === 'AbortError';
      patch(t.id, {
        status: cancelled ? 'cancelled' : 'error',
        error: cancelled ? null : (err as Error).message,
      });
    } finally {
      jobs.delete(t.id);
      pump();
    }
  };

  return {
    items: [],
    doneSeq: 0,
    lastDir: null,
    enqueue(dir, files) {
      const added: Transfer[] = files.map((f) => {
        const id = ++seq;
        jobs.set(id, { file: f.file, overwrite: !!f.overwrite, ctrl: new AbortController() });
        return { id, name: f.name, dir, size: f.file.size, sent: 0, status: 'queued', error: null };
      });
      set({ items: [...get().items, ...added] });
      pump();
    },
    cancel(id) {
      const job = jobs.get(id);
      if (job) job.ctrl.abort();
      const t = get().items.find((x) => x.id === id);
      if (t?.status === 'queued') {
        jobs.delete(id);
        patch(id, { status: 'cancelled' });
      }
    },
    clearFinished() {
      set({ items: get().items.filter((t) => t.status === 'queued' || t.status === 'running') });
    },
  };
});

/** Full path an upload lands at (for messages). */
export const transferPath = (t: Transfer) => joinPath(t.dir, t.name);
