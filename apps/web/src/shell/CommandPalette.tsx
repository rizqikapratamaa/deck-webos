import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppWindow, FolderOpen, Lock, type LucideIcon } from 'lucide-react';
import { APPS, appAvailable, appOpenArgs } from '../apps/registry';
import type { AppDef } from '../apps/types';
import { openFolder } from '../lib/open';
import { useAuth } from '../stores/auth';
import { useWm, wm } from '../wm/store';
import styles from './CommandPalette.module.css';

interface Cmd {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  run: () => void;
}

/** Ctrl/Cmd+K: apps, open windows, actions; a path starting with / or ~ opens Files there. */
export function CommandPalette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const windows = useWm((s) => s.windows);
  const home = useAuth((s) => s.state?.home ?? '~');
  const hermesUrl = useAuth((s) => s.state?.hermesUrl ?? null);
  const lock = useAuth((s) => s.lock);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const cmds = useMemo<Cmd[]>(() => {
    const query = q.trim();
    const out: Cmd[] = [];
    if (query.startsWith('/') || query.startsWith('~')) {
      const path = query.startsWith('~') ? home + query.slice(1) : query;
      out.push({
        id: 'path',
        label: `Open ${path}`,
        hint: 'Files',
        icon: FolderOpen,
        run: () => openFolder(path),
      });
    }
    const all: Cmd[] = [
      ...(Object.values(APPS) as AppDef[])
        .filter((a) => appAvailable(a.id, hermesUrl))
        .map((a) => ({
          id: `app:${a.id}`,
          label: a.title,
          hint: a.description,
          icon: a.icon,
          run: () => wm.open(appOpenArgs(a.id)),
        })),
      ...windows.map((w) => ({
        id: `win:${w.id}`,
        label: w.title,
        hint: `Window · ${APPS[w.app].title}`,
        icon: AppWindow,
        run: () => wm.focus(w.id),
      })),
      {
        id: 'lock',
        label: 'Lock now',
        hint: 'Action',
        icon: Lock,
        run: () => void lock('Locked.'),
      },
    ];
    if (out.length) return out;
    const needle = query.toLowerCase();
    return needle ? all.filter((c) => `${c.label} ${c.hint}`.toLowerCase().includes(needle)) : all;
  }, [q, windows, home, lock, hermesUrl]);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => setSel(0), [q]);

  const run = (c: Cmd | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((i) => Math.min(cmds.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(cmds[sel]);
    }
  };

  return createPortal(
    <div className={styles.scrim} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={styles.panel} role="dialog" aria-modal="true" aria-label="Command palette">
        <input
          ref={input}
          className={styles.input}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={cmds[sel] ? `${listId}-${sel}` : undefined}
          aria-label="Search apps, windows and actions, or type a path"
          placeholder="Search apps, windows, actions, or type /path"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
        />
        <ul id={listId} role="listbox" className={styles.list}>
          {cmds.map((c, i) => (
            <li
              key={c.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === sel}
              className={styles.option}
              onPointerMove={() => setSel(i)}
              onClick={() => run(c)}
            >
              <c.icon size={16} aria-hidden />
              <span className={styles.label}>{c.label}</span>
              <span className={styles.hint}>{c.hint}</span>
            </li>
          ))}
          {cmds.length === 0 && <li className={styles.empty}>No matches</li>}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
