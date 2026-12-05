import { useEffect, useState } from 'react';
import type { TermInfo } from '@deck/shared';
import { api } from '../../api/client';
import { toast } from '../../stores/toasts';
import { formatDate } from '../../lib/format';
import { Dialog } from '../../shell/Dialog';
import styles from './Terminal.module.css';

interface TermList {
  sessions: TermInfo[];
  tmux: boolean;
  max: number;
}

/** Server-side sessions: reattach in a new tab or kill (ADR-0008). */
export function SessionList(props: {
  openIds: string[];
  /** Bumped by the parent after a kill so the list reloads. */
  version: number;
  signal: AbortSignal;
  onOpen: (s: TermInfo) => void;
  onKill: (id: string) => void;
  onClose: () => void;
}) {
  const [list, setList] = useState<TermList | null>(null);
  const { signal, version } = props;

  useEffect(() => {
    api<TermList>('/api/term', { signal }).then(setList, toast.fail);
  }, [signal, version]);

  return (
    <Dialog title="Terminal sessions" onClose={props.onClose} width={620}>
      {!list ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <p className="muted">
            {list.tmux
              ? `${list.sessions.length} of at most ${list.max} sessions. Detached sessions keep running until you end them.`
              : 'tmux is not installed on the server: sessions end when their tab closes.'}
          </p>
          {list.sessions.length === 0 ? (
            <p>No sessions.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">Session</th>
                    <th scope="col">Started</th>
                    <th scope="col">Last activity</th>
                    <th scope="col">Clients</th>
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.sessions.map((s) => {
                    const open = props.openIds.includes(s.id);
                    return (
                      <tr key={s.id}>
                        <td className="mono">{s.id}</td>
                        <td>{formatDate(s.createdAt)}</td>
                        <td>{formatDate(s.lastActivity)}</td>
                        <td>{s.attached}</td>
                        <td className={styles.rowActions}>
                          <button type="button" className="btn" onClick={() => props.onOpen(s)}>
                            {open ? 'Show' : 'Attach'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger"
                            onClick={() => props.onKill(s.id)}
                          >
                            End
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}
