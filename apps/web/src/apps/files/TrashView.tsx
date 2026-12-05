import { useCallback, useEffect, useState } from 'react';
import { parentPath, type TrashItem } from '@deck/shared';
import { RotateCcw, Trash2 } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { ConfirmDialog } from '../../shell/Dialog';
import { formatBytes, formatDate } from '../../lib/format';
import { toast } from '../../stores/toasts';
import { useConflictPrompt } from './Dialogs';
import styles from './Files.module.css';

/** Trash: restore (with conflict prompt), delete forever, empty (ADR-0007). */
export function TrashView({
  signal,
  onReveal,
}: {
  signal: AbortSignal;
  onReveal: (dir: string) => void;
}) {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [confirm, setConfirm] = useState<{ item: TrashItem | null } | null>(null);
  const conflict = useConflictPrompt();

  const load = useCallback(() => {
    setError(null);
    api<{ items: TrashItem[] }>('/api/fs/trash', { signal })
      .then((r) => setItems(r.items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))))
      .catch((err: Error) => err.name !== 'AbortError' && setError(err));
  }, [signal]);
  useEffect(load, [load]);

  const restore = async (it: TrashItem) => {
    let onConflict: 'fail' | 'overwrite' | 'rename' = 'fail';
    for (;;) {
      try {
        const r = await api<{ path: string }>('/api/fs/trash/restore', {
          method: 'POST',
          json: { id: it.id, onConflict },
          signal,
        });
        toast.ok(`Restored ${it.name} to ${parentPath(r.path)}`);
        return load();
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 409 && onConflict === 'fail'))
          return toast.fail(err);
        const c = await conflict.ask(it.name, false);
        if (c.policy === 'skip' || c.policy === 'cancel') return;
        onConflict = c.policy;
      }
    }
  };

  const remove = async (item: TrashItem | null) => {
    setConfirm(null);
    try {
      if (item) {
        await api('/api/fs/trash/delete', { method: 'POST', json: { id: item.id }, signal });
        toast.ok(`Deleted ${item.name} forever`);
      } else {
        const r = await api<{ removed: number }>('/api/fs/trash/empty', { method: 'POST', signal });
        toast.ok(`Emptied the Trash (${r.removed} item${r.removed === 1 ? '' : 's'})`);
      }
    } catch (err) {
      toast.fail(err);
    }
    load();
  };

  return (
    <div className={styles.trash}>
      <div className={styles.trashBar}>
        <span className="muted">
          {items ? `${items.length} item${items.length === 1 ? '' : 's'} in the Trash` : 'Trash'}
        </span>
        <button
          type="button"
          className="btn btn-danger"
          disabled={!items?.length}
          onClick={() => setConfirm({ item: null })}
        >
          <Trash2 size={14} aria-hidden /> Empty Trash
        </button>
      </div>
      {error ? (
        <div className={styles.state} role="alert">
          <p>{error.message}</p>
          <button type="button" className="btn" onClick={load}>
            Retry
          </button>
        </div>
      ) : !items ? (
        <div className={styles.state}>Loading…</div>
      ) : items.length === 0 ? (
        <div className={styles.state}>The Trash is empty.</div>
      ) : (
        <div className={styles.trashScroll}>
          <table className={styles.trashTable}>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Original location</th>
                <th scope="col">Deleted</th>
                <th scope="col">Size</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id}>
                  <td>{it.name}</td>
                  <td>
                    <button
                      type="button"
                      className={`${styles.linkBtn} mono`}
                      title="Open the original folder"
                      onClick={() => onReveal(parentPath(it.originalPath))}
                    >
                      {it.originalPath}
                    </button>
                  </td>
                  <td>{formatDate(Date.parse(it.deletedAt))}</td>
                  <td>{it.type === 'dir' ? '—' : formatBytes(it.size)}</td>
                  <td className={styles.trashActions}>
                    <button type="button" className="btn" onClick={() => void restore(it)}>
                      <RotateCcw size={14} aria-hidden /> Restore
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      aria-label={`Delete ${it.name} forever`}
                      onClick={() => setConfirm({ item: it })}
                    >
                      Delete forever
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm.item ? 'Delete forever?' : 'Empty the Trash?'}
          message={
            confirm.item
              ? `${confirm.item.name} will be deleted permanently. This cannot be undone.`
              : `All ${items?.length ?? 0} items in the Trash will be deleted permanently. This cannot be undone.`
          }
          confirmLabel={confirm.item ? 'Delete forever' : 'Empty Trash'}
          danger
          onConfirm={() => void remove(confirm.item)}
          onCancel={() => setConfirm(null)}
        />
      )}
      {conflict.element}
    </div>
  );
}
