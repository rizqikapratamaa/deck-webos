import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { joinPath, parentPath, type FsEntry, type ListResponse } from '@deck/shared';
import {
  ExternalLink,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { api, ApiError, enc } from '../api/client';
import { NameDialog } from '../apps/files/Dialogs';
import { TypeIcon } from '../apps/files/EntryView';
import { freeName, sortEntries, type Sort } from '../apps/files/logic';
import { kindFor } from '../lib/filetypes';
import { openEntry, openFolder } from '../lib/open';
import { useAuth } from '../stores/auth';
import { toast } from '../stores/toasts';
import { useTransfers } from '../stores/transfers';
import { ContextMenu, type MenuItem } from './ContextMenu';
import styles from './DesktopIcons.module.css';

const REFRESH_MS = 15_000;
const SORT: Sort = { key: 'name', dir: 1 };

type Dialog = { kind: 'folder' | 'file' } | { kind: 'rename'; entry: FsEntry } | null;

/** Icons for ~/Desktop on the wallpaper (ADR-0020). Desktop layout only, not on phones. */
export function DesktopIcons() {
  const home = useAuth((s) => s.state?.home ?? null);
  const dir = home ? joinPath(home, 'Desktop') : null;
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [missing, setMissing] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dropping, setDropping] = useState(false);

  const reload = useCallback(async () => {
    if (!dir) return;
    try {
      const r = await api<ListResponse>(`/api/fs/list?path=${enc(dir)}`);
      setEntries(sortEntries(r.entries, SORT, false));
      setMissing(false);
    } catch (err) {
      setEntries([]);
      setMissing(err instanceof ApiError && err.status === 404);
    }
  }, [dir]);

  useEffect(() => {
    void reload();
    const t = setInterval(
      () => document.visibilityState === 'visible' && void reload(),
      REFRESH_MS,
    );
    return () => clearInterval(t);
  }, [reload]);

  // Uploads that land here (from this layer or from Files) show up at once.
  const doneSeq = useTransfers((s) => s.doneSeq);
  useEffect(() => {
    if (useTransfers.getState().lastDir === dir) void reload();
  }, [doneSeq, dir, reload]);

  const taken = useMemo(() => new Set(entries.map((e) => e.name)), [entries]);

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      toast.fail(err);
    }
    void reload();
  };

  const create = (name: string, folder: boolean) => {
    setDialog(null);
    void run(() =>
      api(`/api/fs/${folder ? 'mkdir' : 'touch'}`, {
        method: 'POST',
        json: { path: joinPath(dir!, name) },
      }),
    );
  };

  const rename = (e: FsEntry, name: string) => {
    setDialog(null);
    if (name === e.name) return;
    void run(() =>
      api('/api/fs/rename', {
        method: 'POST',
        json: { from: e.path, to: joinPath(parentPath(e.path), name), onConflict: 'fail' },
      }),
    );
  };

  const trash = (e: FsEntry) =>
    run(async () => {
      await api('/api/fs/entry', { method: 'DELETE', json: { path: e.path } });
      toast.ok(`Moved ${e.name} to the Trash`);
    });

  const upload = (files: File[]) => {
    const max = useAuth.getState().state?.maxUploadBytes ?? Infinity;
    const names = new Set(taken);
    const jobs = [];
    for (const file of files) {
      if (file.size > max) {
        toast.error(`${file.name} is larger than the upload limit.`);
        continue;
      }
      const name = freeName(file.name, names);
      names.add(name);
      jobs.push({ file, name });
    }
    if (jobs.length) useTransfers.getState().enqueue(dir!, jobs);
  };

  const iconMenu = (e: FsEntry): MenuItem[] => [
    { label: 'Open', icon: ExternalLink, onSelect: () => openEntry(e) },
    {
      label: 'Rename',
      icon: Pencil,
      shortcut: 'F2',
      onSelect: () => setDialog({ kind: 'rename', entry: e }),
    },
    'separator',
    {
      label: 'Move to Trash',
      icon: Trash2,
      danger: true,
      shortcut: 'Del',
      onSelect: () => void trash(e),
    },
  ];

  const backgroundMenu = (): MenuItem[] =>
    missing
      ? [
          {
            label: 'Create Desktop folder',
            icon: FolderPlus,
            onSelect: () =>
              void run(() => api('/api/fs/mkdir', { method: 'POST', json: { path: dir } })),
          },
          { label: 'Refresh', icon: RefreshCw, onSelect: () => void reload() },
        ]
      : [
          { label: 'New Folder', icon: FolderPlus, onSelect: () => setDialog({ kind: 'folder' }) },
          { label: 'New Text File', icon: FilePlus, onSelect: () => setDialog({ kind: 'file' }) },
          'separator',
          { label: 'Open in Files', icon: FolderOpen, onSelect: () => openFolder(dir!) },
          { label: 'Refresh', icon: RefreshCw, onSelect: () => void reload() },
        ];

  if (!dir) return null;

  const allowDrop = (e: DragEvent) => {
    if (missing || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setDropping(true);
  };

  return (
    <div
      className={styles.layer}
      data-drop={dropping || undefined}
      onClick={(e) => e.target === e.currentTarget && setSel(null)}
      onContextMenu={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        setSel(null);
        setMenu({ x: e.clientX, y: e.clientY, items: backgroundMenu() });
      }}
      onDragOver={allowDrop}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        setDropping(false);
        if (missing || !e.dataTransfer.files.length) return;
        e.preventDefault();
        upload([...e.dataTransfer.files]);
      }}
    >
      <ul className={styles.grid} role="listbox" aria-label="Desktop">
        {entries.map((e) => (
          <li key={e.name} role="presentation">
            <button
              type="button"
              role="option"
              aria-selected={sel === e.name}
              className={styles.icon}
              title={e.name}
              onClick={() => setSel(e.name)}
              onDoubleClick={() => openEntry(e)}
              onContextMenu={(ev) => {
                ev.preventDefault();
                setSel(e.name);
                setMenu({ x: ev.clientX, y: ev.clientY, items: iconMenu(e) });
              }}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') openEntry(e);
                else if (ev.key === 'Delete') void trash(e);
                else if (ev.key === 'F2') setDialog({ kind: 'rename', entry: e });
                else return;
                ev.preventDefault();
              }}
            >
              <Glyph entry={e} />
              <span className={styles.label}>{e.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />
      )}
      {dialog?.kind === 'rename' && (
        <NameDialog
          title={`Rename ${dialog.entry.name}`}
          confirmLabel="Rename"
          initial={dialog.entry.name}
          taken={new Set([...taken].filter((n) => n !== dialog.entry.name))}
          onSubmit={(n) => rename(dialog.entry, n)}
          onClose={() => setDialog(null)}
        />
      )}
      {(dialog?.kind === 'folder' || dialog?.kind === 'file') && (
        <NameDialog
          title={dialog.kind === 'folder' ? 'New folder' : 'New text file'}
          confirmLabel="Create"
          taken={taken}
          onSubmit={(n) => create(n, dialog.kind === 'folder')}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

/** Thumbnail for images (falls back to the type icon), the type icon otherwise. */
function Glyph({ entry }: { entry: FsEntry }) {
  const [failed, setFailed] = useState(false);
  const kind = kindFor(entry);
  if ((kind === 'image' || kind === 'image-unsupported') && !failed)
    return (
      <img
        className={styles.thumb}
        src={`/api/fs/thumb?path=${enc(entry.path)}&size=128&m=${entry.mtime}`}
        alt=""
        draggable={false}
        onError={() => setFailed(true)}
      />
    );
  return <TypeIcon entry={entry} size={40} />;
}
