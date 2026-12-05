import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  baseName,
  isValidName,
  joinPath,
  parentPath,
  type ConflictPolicy,
  type FsEntry,
  type ListResponse,
  type SearchResponse,
} from '@deck/shared';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileArchive,
  FilePlus,
  FolderPlus,
  HardDrive,
  Home,
  Info,
  LayoutGrid,
  List,
  Lock,
  PanelLeft,
  Pencil,
  RefreshCw,
  Scissors,
  Search,
  Trash2,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import { api, ApiError, download, enc, rawUrl } from '../../api/client';
import { ContextMenu, type MenuItem } from '../../shell/ContextMenu';
import { useLongPress } from '../../lib/hooks';
import { formatBytes } from '../../lib/format';
import { openEntry } from '../../lib/open';
import { sudoActive, useAuth } from '../../stores/auth';
import { toast } from '../../stores/toasts';
import { useTransfers } from '../../stores/transfers';
import { wm } from '../../wm/store';
import type { AppProps } from '../types';
import { useFileClipboard } from './clipboard';
import { NameDialog, PropertiesDialog, useConflictPrompt, type ConflictChoice } from './Dialogs';
import { EntryView } from './EntryView';
import {
  crumbs,
  freeName,
  isDir,
  rangeNames,
  relativeTo,
  resolveInput,
  sortEntries,
  type Sort,
  type SortKey,
} from './logic';
import { TrashView } from './TrashView';
import styles from './Files.module.css';

/** Drag payload for entries dragged within or across Files windows. */
const DND = 'application/x-deck-paths';
const MOD = /Mac|iP(hone|ad|od)/.test(navigator.platform) ? '⌘' : 'Ctrl+';
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

type DialogState = { kind: 'new'; dir: boolean } | { kind: 'props'; path: string };

function PathBar(props: { path: string; home: string; onGo: (p: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (editing)
    return (
      <input
        className={`input mono ${styles.pathInput}`}
        defaultValue={props.path}
        aria-label="Path"
        autoFocus
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') setEditing(false);
          if (e.key !== 'Enter') return;
          const to = resolveInput(e.currentTarget.value, props.path, props.home);
          setEditing(false);
          if (to) props.onGo(to);
        }}
      />
    );
  const parts = crumbs(props.path);
  return (
    <nav
      className={styles.crumbs}
      aria-label="Path"
      onClick={(e) => e.target === e.currentTarget && setEditing(true)}
    >
      {parts.map((c, i) => (
        <span key={c.path} className={styles.crumb}>
          {i > 1 && <span aria-hidden>/</span>}
          <button
            type="button"
            className={styles.crumbBtn}
            aria-current={i === parts.length - 1 ? 'location' : undefined}
            onClick={() => props.onGo(c.path)}
          >
            {c.name}
          </button>
        </span>
      ))}
      <button
        type="button"
        className={`icon-btn ${styles.crumbEdit}`}
        aria-label="Type a path"
        title="Type a path"
        onClick={() => setEditing(true)}
      >
        <Pencil size={13} aria-hidden />
      </button>
    </nav>
  );
}

export default function FilesApp({ win, mobile, signal }: AppProps) {
  const auth = useAuth((s) => s.state);
  const home = auth?.home ?? '/';
  const roots = (auth?.roots ?? []).filter((r) => r !== home);
  const props = win.props as { path?: unknown; view?: unknown; hidden?: unknown };

  const [path, setPath] = useState(
    typeof props.path === 'string' && props.path.startsWith('/') ? props.path : home,
  );
  const [hist, setHist] = useState<{ back: string[]; fwd: string[] }>({ back: [], fwd: [] });
  const [trash, setTrash] = useState(false);
  const [view, setView] = useState<'list' | 'icons'>(props.view === 'icons' ? 'icons' : 'list');
  const [hidden, setHidden] = useState(props.hidden === true);
  const [sort, setSort] = useState<Sort>({ key: 'name', dir: 1 });
  const [listing, setListing] = useState<ListResponse | null>(null);
  const [loadErr, setLoadErr] = useState<Error | null>(null);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState(0);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<{
    q: string;
    results: string[] | null;
    truncated: boolean;
  } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [sideOpen, setSideOpen] = useState(!mobile);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const anchor = useRef(0);
  const pendingSelect = useRef<string | null>(null);
  const lastPointer = useRef('mouse');
  const longPressed = useRef(false);
  const lpTarget = useRef<Element | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const conflict = useConflictPrompt();
  const clip = useFileClipboard();
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const closeDialog = useCallback(() => setDialog(null), []);

  const sudo = sudoActive(auth, useAuth.getState().now());
  const canWrite = !!listing && (listing.writable || sudo);
  const entries = useMemo(
    () => (listing ? sortEntries(listing.entries, sort, hidden) : []),
    [listing, sort, hidden],
  );
  const names = useMemo(() => entries.map((e) => e.name), [entries]);
  const selected = entries.filter((e) => sel.has(e.name));
  const cutSet = useMemo(() => new Set(clip.op === 'cut' ? clip.paths : []), [clip.op, clip.paths]);

  // Listing (kept while reloading the same folder, cleared on navigation in go()).
  useEffect(() => {
    if (trash) return;
    const ctrl = new AbortController();
    const sig = AbortSignal.any([signal, ctrl.signal]);
    setLoading(true);
    api<ListResponse>(`/api/fs/list?path=${enc(path)}`, { signal: sig })
      .then((r) => {
        setListing(r);
        setLoadErr(null);
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return;
        setListing(null);
        setLoadErr(err);
      })
      .finally(() => !sig.aborted && setLoading(false));
    return () => ctrl.abort();
  }, [path, tick, trash, signal]);

  useEffect(() => {
    wm.setTitle(win.id, trash ? 'Trash' : baseName(path) || '/');
  }, [win.id, path, trash]);
  useEffect(() => {
    wm.setProps(win.id, { path, view, hidden });
  }, [win.id, path, view, hidden]);

  // Reload when an upload into this folder finishes.
  const doneSeq = useTransfers((s) => s.doneSeq);
  const seenSeq = useRef(doneSeq);
  useEffect(() => {
    if (doneSeq === seenSeq.current) return;
    seenSeq.current = doneSeq;
    if (useTransfers.getState().lastDir === path) reload();
  }, [doneSeq, path, reload]);

  // Select a name once it shows up (after create, rename, reveal).
  useEffect(() => {
    const n = pendingSelect.current;
    const i = n === null ? -1 : names.indexOf(n);
    if (i < 0) return;
    pendingSelect.current = null;
    setSel(new Set([n!]));
    setFocus(i);
    anchor.current = i;
  }, [names]);

  const go = (to: string, record = true) => {
    setTrash(false);
    setSearch(null);
    setQuery('');
    if (mobile) setSideOpen(false);
    if (to === path) {
      if (!trash) reload();
      return;
    }
    if (record) setHist((h) => ({ back: [...h.back, path].slice(-100), fwd: [] }));
    setPath(to);
    setListing(null);
    setLoadErr(null);
    setSel(new Set());
    setFocus(0);
    setRenaming(null);
  };
  const back = () => {
    const prev = hist.back.at(-1);
    if (prev === undefined) return;
    setHist({ back: hist.back.slice(0, -1), fwd: [path, ...hist.fwd] });
    go(prev, false);
  };
  const forward = () => {
    const next = hist.fwd[0];
    if (next === undefined) return;
    setHist({ back: [...hist.back, path], fwd: hist.fwd.slice(1) });
    go(next, false);
  };
  const up = () => path !== '/' && go(parentPath(path));
  const exitSearch = () => {
    setSearch(null);
    setQuery('');
  };

  const open = (e: FsEntry) => (isDir(e) ? go(e.path) : openEntry(e));
  const targets = (e?: FsEntry) => (e && !sel.has(e.name) ? [e] : selected);

  /** Server-side move/copy with the conflict prompt (ADR-0006 onConflict). */
  const transfer = async (paths: string[], dest: string, op: 'copy' | 'move') => {
    const list = paths.filter((p) => p !== dest && (op === 'copy' || parentPath(p) !== dest));
    let all: ConflictChoice | null = null;
    let n = 0;
    outer: for (const from of list) {
      // Copy into the same folder always duplicates; replacing a file with itself makes no sense.
      let onConflict: ConflictPolicy = parentPath(from) === dest ? 'rename' : 'fail';
      for (;;) {
        try {
          await api(`/api/fs/${op === 'move' ? 'rename' : 'copy'}`, {
            method: 'POST',
            json: { from, to: joinPath(dest, baseName(from)), onConflict },
            signal,
          });
          n++;
          break;
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 409 && onConflict === 'fail')) {
            toast.fail(err);
            break outer;
          }
          const c: ConflictChoice = all ?? (await conflict.ask(baseName(from), list.length > 1));
          if (c.all) all = c;
          if (c.policy === 'cancel') break outer;
          if (c.policy === 'skip') break;
          onConflict = c.policy;
        }
      }
    }
    if (n) toast.ok(`${op === 'move' ? 'Moved' : 'Copied'} ${plural(n, 'item')}`);
    reload();
    return n;
  };

  const paste = async (dest: string) => {
    const { op, paths } = useFileClipboard.getState();
    if (!op) return;
    const n = await transfer(paths, dest, op === 'cut' ? 'move' : 'copy');
    if (op === 'cut' && n) useFileClipboard.getState().clear();
  };

  const trashItems = async (list: FsEntry[]) => {
    let n = 0;
    for (const e of list) {
      try {
        await api('/api/fs/entry', { method: 'DELETE', json: { path: e.path }, signal });
        n++;
      } catch (err) {
        toast.fail(err);
        break;
      }
    }
    if (n) toast.ok(`Moved ${plural(n, 'item')} to the Trash`);
    setSel(new Set());
    reload();
  };

  const commitRename = async (e: FsEntry, name: string) => {
    setRenaming(null);
    if (name === e.name) return;
    if (!isValidName(name)) return toast.error('That name is not allowed.');
    try {
      await api('/api/fs/rename', {
        method: 'POST',
        json: { from: e.path, to: joinPath(parentPath(e.path), name), onConflict: 'fail' },
        signal,
      });
      pendingSelect.current = name;
      reload();
    } catch (err) {
      toast.fail(err);
    }
  };

  const create = async (name: string, dir: boolean) => {
    setDialog(null);
    try {
      await api(`/api/fs/${dir ? 'mkdir' : 'touch'}`, {
        method: 'POST',
        json: { path: joinPath(path, name) },
        signal,
      });
      pendingSelect.current = name;
      reload();
    } catch (err) {
      toast.fail(err);
    }
  };

  /** Size limit, then Replace / Keep both / Skip per name clash, then queue (ADR-0006). */
  const upload = async (files: File[], dest: string) => {
    const max = auth?.maxUploadBytes ?? Infinity;
    const big = files.filter((f) => f.size > max);
    if (big.length)
      toast.error(
        `${big.map((f) => f.name).join(', ')}: larger than the ${formatBytes(max)} upload limit, not uploaded.`,
      );
    const ok = files.filter((f) => f.size <= max && isValidName(f.name));
    if (!ok.length) return;
    let existing: FsEntry[];
    try {
      existing =
        dest === path && listing
          ? listing.entries
          : (await api<ListResponse>(`/api/fs/list?path=${enc(dest)}`, { signal })).entries;
    } catch (err) {
      return toast.fail(err);
    }
    const taken = new Set(existing.map((e) => e.name));
    const jobs: { file: File; name: string; overwrite: boolean }[] = [];
    let all: ConflictChoice | null = null;
    for (const file of ok) {
      let name = file.name;
      let overwrite = false;
      if (taken.has(name)) {
        const c: ConflictChoice = all ?? (await conflict.ask(name, ok.length > 1));
        if (c.all) all = c;
        if (c.policy === 'cancel') break;
        if (c.policy === 'skip') continue;
        if (c.policy === 'overwrite') overwrite = true;
        else name = freeName(name, taken);
      }
      taken.add(name);
      jobs.push({ file, name, overwrite });
    }
    if (jobs.length) useTransfers.getState().enqueue(dest, jobs);
  };

  /* ---- drag and drop ---- */
  const dragKind = (e: React.DragEvent) =>
    e.dataTransfer.types.includes(DND)
      ? 'entries'
      : e.dataTransfer.types.includes('Files')
        ? 'files'
        : null;
  const allowDrop = (e: React.DragEvent, key: string, writable: boolean) => {
    const k = dragKind(e);
    if (!k || !writable) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = k === 'files' || e.altKey ? 'copy' : 'move';
    if (dropOn !== key) setDropOn(key);
  };
  const drop = (e: React.DragEvent, dest: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDropOn(null);
    const raw = e.dataTransfer.getData(DND);
    if (raw) {
      let paths: unknown;
      try {
        paths = JSON.parse(raw);
      } catch {
        return;
      }
      if (Array.isArray(paths) && paths.every((p) => typeof p === 'string' && p.startsWith('/')))
        void transfer(paths as string[], dest, e.altKey ? 'copy' : 'move');
      return;
    }
    let dirs = 0;
    const files: File[] = [];
    for (const it of e.dataTransfer.items) {
      if (it.kind !== 'file') continue;
      if (it.webkitGetAsEntry()?.isDirectory) dirs++;
      else {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (dirs)
      toast.error(
        `Folders cannot be uploaded (${plural(dirs, 'folder')} skipped). Upload the files inside, or a zip.`,
      );
    if (files.length) void upload(files, dest);
  };
  const dragStart = (i: number, e: React.DragEvent) => {
    const ent = entries[i]!;
    const list = sel.has(ent.name) ? selected : [ent];
    if (!sel.has(ent.name)) setSel(new Set([ent.name]));
    const paths = list.map((x) => x.path);
    e.dataTransfer.setData(DND, JSON.stringify(paths));
    e.dataTransfer.setData('text/plain', paths.join('\n'));
    e.dataTransfer.effectAllowed = 'copyMove';
  };

  /* ---- context menus ---- */
  const entryMenu = (e: FsEntry): MenuItem[] => {
    const list = targets(e);
    const paths = list.map((x) => x.path);
    const dir = isDir(e);
    const files = list.filter((x) => !isDir(x));
    return [
      { label: 'Open', icon: ExternalLink, shortcut: 'Enter', onSelect: () => open(e) },
      {
        label: 'Download',
        icon: Download,
        disabled: files.length === 0,
        onSelect: () => files.forEach((x) => download(rawUrl(x.path, true))),
      },
      ...(dir
        ? [
            {
              label: 'Download as zip',
              icon: FileArchive,
              onSelect: () => download(`/api/fs/zip?path=${enc(e.path)}`),
            },
          ]
        : []),
      'separator',
      {
        label: 'Rename',
        icon: Pencil,
        shortcut: 'F2',
        disabled: !canWrite || list.length > 1,
        onSelect: () => setRenaming(e.name),
      },
      { label: 'Copy', icon: Copy, shortcut: `${MOD}C`, onSelect: () => clip.set('copy', paths) },
      {
        label: 'Cut',
        icon: Scissors,
        shortcut: `${MOD}X`,
        disabled: !canWrite,
        onSelect: () => clip.set('cut', paths),
      },
      {
        label: dir && list.length === 1 ? 'Paste into folder' : 'Paste',
        icon: ClipboardPaste,
        shortcut: `${MOD}V`,
        disabled: !clip.op || !canWrite,
        onSelect: () => void paste(dir && list.length === 1 ? e.path : path),
      },
      'separator',
      {
        label: 'Move to Trash',
        icon: Trash2,
        shortcut: 'Del',
        danger: true,
        disabled: !canWrite,
        onSelect: () => void trashItems(list),
      },
      'separator',
      {
        label: 'Properties',
        icon: Info,
        onSelect: () => setDialog({ kind: 'props', path: e.path }),
      },
    ];
  };
  const emptyMenu = (): MenuItem[] => [
    {
      label: 'New folder',
      icon: FolderPlus,
      disabled: !canWrite,
      onSelect: () => setDialog({ kind: 'new', dir: true }),
    },
    {
      label: 'New file',
      icon: FilePlus,
      disabled: !canWrite,
      onSelect: () => setDialog({ kind: 'new', dir: false }),
    },
    {
      label: 'Upload',
      icon: Upload,
      disabled: !canWrite,
      onSelect: () => fileInput.current?.click(),
    },
    {
      label: 'Paste',
      icon: ClipboardPaste,
      shortcut: `${MOD}V`,
      disabled: !clip.op || !canWrite,
      onSelect: () => void paste(path),
    },
    'separator',
    { label: 'Refresh', icon: RefreshCw, onSelect: reload },
    { label: 'Properties', icon: Info, onSelect: () => setDialog({ kind: 'props', path }) },
  ];
  const menuAt = (x: number, y: number, target: Element | null) => {
    if (!listing) return;
    const el = target?.closest<HTMLElement>('[data-idx]');
    const i = el ? Number(el.dataset.idx) : -1;
    const ent = entries[i];
    if (ent) {
      if (!sel.has(ent.name)) {
        setSel(new Set([ent.name]));
        anchor.current = i;
      }
      setFocus(i);
    }
    setMenu({ x, y, items: ent ? entryMenu(ent) : emptyMenu() });
  };
  const longPress = useLongPress((x, y) => {
    longPressed.current = true;
    menuAt(x, y, lpTarget.current);
  });

  /* ---- selection and keyboard ---- */
  const onItemClick = (i: number, e: React.MouseEvent) => {
    if (longPressed.current) {
      longPressed.current = false;
      return;
    }
    const n = names[i]!;
    const mod = e.metaKey || e.ctrlKey;
    setFocus(i);
    if (lastPointer.current === 'touch' && !mod && !e.shiftKey) return open(entries[i]!);
    if (e.shiftKey) {
      const r = rangeNames(names, anchor.current, i);
      setSel((prev) => new Set(mod ? [...prev, ...r] : r));
      return;
    }
    anchor.current = i;
    if (mod)
      setSel((prev) => {
        const s = new Set(prev);
        if (!s.delete(n)) s.add(n);
        return s;
      });
    else setSel(new Set([n]));
  };
  const onMove = (i: number, extend: boolean) => {
    setFocus(i);
    if (extend) return setSel(new Set(rangeNames(names, anchor.current, i)));
    anchor.current = i;
    setSel(new Set([names[i]!]));
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (menu || dialog || (e.target as HTMLElement).closest('input, textarea, select, button'))
      return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const cur = entries[focus];
    if (k === 'Escape') {
      if (search) exitSearch();
      else setSel(new Set());
    } else if (trash || search) return;
    else if (mod && k === 'a') setSel(new Set(names));
    else if (mod && k === 'c' && selected.length)
      clip.set(
        'copy',
        selected.map((x) => x.path),
      );
    else if (mod && k === 'x' && selected.length && canWrite)
      clip.set(
        'cut',
        selected.map((x) => x.path),
      );
    else if (mod && k === 'v' && canWrite) void paste(path);
    else if (mod && k === 'Backspace' && selected.length && canWrite) void trashItems(selected);
    else if ((e.altKey && k === 'ArrowUp') || (k === 'Backspace' && !mod)) up();
    else if (e.altKey && k === 'ArrowLeft') back();
    else if (e.altKey && k === 'ArrowRight') forward();
    else if (k === 'Enter' && cur) open(cur);
    else if (k === 'F2' && cur && canWrite) setRenaming(cur.name);
    else if (k === 'Delete' && selected.length && canWrite) void trashItems(selected);
    else return;
    e.preventDefault();
  };

  const runSearch = async (q: string) => {
    if (!q.trim()) return exitSearch();
    setSearch({ q, results: null, truncated: false });
    try {
      const r = await api<SearchResponse>(`/api/fs/search?path=${enc(path)}&q=${enc(q)}`, {
        signal,
      });
      setSearch((s) => (s?.q === q ? { q, ...r } : s));
    } catch (err) {
      toast.fail(err);
      setSearch(null);
    }
  };
  const openPath = async (p: string) => {
    try {
      const st = await api<FsEntry>(`/api/fs/stat?path=${enc(p)}`, { signal });
      open(st);
    } catch (err) {
      toast.fail(err);
    }
  };
  const reveal = (p: string) => {
    const name = baseName(p);
    if (name.startsWith('.')) setHidden(true);
    pendingSelect.current = name;
    go(parentPath(p));
  };

  /* ---- render ---- */
  const sideItem = (label: string, to: string, Icon: typeof Home) => (
    <button
      key={to}
      type="button"
      className={`${styles.sideItem} ${!trash && path === to ? styles.sideActive : ''} ${dropOn === `side:${to}` ? styles.dropOn : ''}`}
      title={to}
      onClick={() => go(to)}
      onDragOver={(e) => allowDrop(e, `side:${to}`, true)}
      onDragLeave={() => setDropOn(null)}
      onDrop={(e) => drop(e, to)}
    >
      <Icon size={16} aria-hidden />
      <span>{label}</span>
    </button>
  );

  const ssh503 = loadErr instanceof ApiError && loadErr.status === 503;
  let body: React.ReactNode;
  if (trash) body = <TrashView signal={signal} onReveal={(d) => go(d)} />;
  else if (search)
    body = (
      <div className={styles.results}>
        <div className={styles.banner} role="status">
          <span>
            {search.results === null
              ? `Searching for “${search.q}”…`
              : `${plural(search.results.length, 'result')} for “${search.q}” in ${path}`}
            {search.truncated && ' (only the first 500 are shown)'}
          </span>
          <button type="button" className="btn btn-ghost" onClick={exitSearch}>
            Back to folder
          </button>
        </div>
        {search.results?.length === 0 && <div className={styles.state}>Nothing found.</div>}
        <ul className={styles.resultList}>
          {search.results?.map((r) => (
            <li key={r} className={styles.result}>
              <button
                type="button"
                className={`${styles.linkBtn} mono`}
                onClick={() => void openPath(r)}
              >
                {relativeTo(path, r)}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => reveal(r)}>
                Reveal
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  else if (loadErr)
    body = (
      <div className={styles.state} role="alert">
        <p>
          {ssh503
            ? 'The connection to the server is down. Deck reconnects on its own.'
            : loadErr.message}
        </p>
        <div className={styles.stateActions}>
          <button type="button" className="btn btn-primary" onClick={reload}>
            Retry
          </button>
          {!ssh503 && path !== home && (
            <button type="button" className="btn" onClick={() => go(home)}>
              Go home
            </button>
          )}
        </div>
      </div>
    );
  else if (!listing) body = <div className={styles.state}>Loading…</div>;
  else
    body = (
      <>
        {listing.truncated && (
          <div className={styles.banner} role="status">
            <TriangleAlert size={14} aria-hidden /> This folder has more than 10 000 entries; only
            the first 10 000 are shown.
          </div>
        )}
        {!canWrite && (
          <div className={styles.banner} role="status">
            <Lock size={14} aria-hidden /> Read-only here: changes need sudo mode.
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void useAuth.getState().requestSudo()}
            >
              Enter sudo mode
            </button>
          </div>
        )}
        <div
          className={styles.main}
          onContextMenu={(e) => {
            e.preventDefault();
            menuAt(e.clientX, e.clientY, e.target as Element);
          }}
          {...longPress}
          onPointerDown={(e) => {
            lastPointer.current = e.pointerType;
            longPressed.current = false;
            lpTarget.current = e.target as Element;
            longPress.onPointerDown(e);
          }}
          onClick={(e) => {
            if (!(e.target as Element).closest('[data-idx]')) setSel(new Set());
          }}
          onDragOver={(e) => allowDrop(e, '.', canWrite)}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn(null);
          }}
          onDrop={(e) => drop(e, path)}
          data-drop={dropOn === '.' || undefined}
        >
          <EntryView
            entries={entries}
            view={view}
            mobile={mobile}
            selected={sel}
            cut={cutSet}
            focus={Math.min(focus, entries.length - 1)}
            renaming={renaming}
            dropOn={dropOn}
            sort={sort}
            label={`Contents of ${baseName(path) || '/'}`}
            onSort={(key: SortKey) =>
              setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : 1 }))
            }
            onMove={onMove}
            onItemClick={onItemClick}
            onItemOpen={(i) => open(entries[i]!)}
            onRename={(e, n) => void commitRename(e, n)}
            onRenameCancel={() => setRenaming(null)}
            onDragStartItem={dragStart}
            onDragOverItem={(i, e) =>
              isDir(entries[i]!) && allowDrop(e, entries[i]!.name, canWrite)
            }
            onDragLeaveItem={() => setDropOn(null)}
            onDropItem={(i, e) => isDir(entries[i]!) && drop(e, entries[i]!.path)}
            empty={
              <div className={styles.state}>
                {loading
                  ? 'Loading…'
                  : listing.entries.length
                    ? 'Only hidden files here.'
                    : 'This folder is empty.'}
                {canWrite && !loading && <span className="muted">Drop files here to upload.</span>}
              </div>
            }
          />
        </div>
      </>
    );

  return (
    <div className={styles.app} onKeyDown={onKey}>
      <div className={styles.toolbar} role="toolbar" aria-label="Files">
        <button
          type="button"
          className="icon-btn"
          aria-label="Sidebar"
          aria-pressed={sideOpen}
          onClick={() => setSideOpen((o) => !o)}
        >
          <PanelLeft size={16} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Back"
          title="Back (Alt+Left)"
          disabled={!hist.back.length}
          onClick={back}
        >
          <ArrowLeft size={16} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Forward"
          title="Forward (Alt+Right)"
          disabled={!hist.fwd.length}
          onClick={forward}
        >
          <ArrowRight size={16} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Up"
          title="Enclosing folder (Alt+Up)"
          disabled={path === '/'}
          onClick={up}
        >
          <ArrowUp size={16} aria-hidden />
        </button>
        <PathBar path={path} home={home} onGo={go} />
        <label className={styles.search}>
          <Search size={14} aria-hidden />
          <input
            type="search"
            className="input"
            placeholder="Search"
            aria-label={`Search in ${path}`}
            value={query}
            disabled={trash}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value) setSearch(null);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') void runSearch(query);
              else if (e.key === 'Escape') exitSearch();
            }}
          />
        </label>
        <div className={styles.tools}>
          <button
            type="button"
            className="icon-btn"
            aria-label={view === 'list' ? 'Icon view' : 'List view'}
            title={view === 'list' ? 'Icon view' : 'List view'}
            onClick={() => setView(view === 'list' ? 'icons' : 'list')}
          >
            {view === 'list' ? (
              <LayoutGrid size={16} aria-hidden />
            ) : (
              <List size={16} aria-hidden />
            )}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Show hidden files"
            aria-pressed={hidden}
            title="Show hidden files"
            onClick={() => setHidden(!hidden)}
          >
            {hidden ? <Eye size={16} aria-hidden /> : <EyeOff size={16} aria-hidden />}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="New folder"
            title="New folder"
            disabled={!canWrite || trash}
            onClick={() => setDialog({ kind: 'new', dir: true })}
          >
            <FolderPlus size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="New file"
            title="New file"
            disabled={!canWrite || trash}
            onClick={() => setDialog({ kind: 'new', dir: false })}
          >
            <FilePlus size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Upload files"
            title="Upload files"
            disabled={!canWrite || trash}
            onClick={() => fileInput.current?.click()}
          >
            <Upload size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Refresh"
            title="Refresh"
            disabled={trash}
            onClick={reload}
          >
            <RefreshCw size={16} aria-hidden className={loading ? styles.spin : undefined} />
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length) void upload(files, path);
          }}
        />
      </div>

      <div className={styles.split}>
        {sideOpen && (
          <>
            {mobile && <div className={styles.sideScrim} onClick={() => setSideOpen(false)} />}
            <nav
              className={`${styles.side} ${mobile ? styles.sideMobile : ''}`}
              aria-label="Places"
            >
              {sideItem('Home', home, Home)}
              {roots.map((r) => sideItem(baseName(r) || '/', r, HardDrive))}
              <button
                type="button"
                className={`${styles.sideItem} ${trash ? styles.sideActive : ''}`}
                onClick={() => {
                  setTrash(true);
                  setSearch(null);
                  if (mobile) setSideOpen(false);
                }}
              >
                <Trash2 size={16} aria-hidden />
                <span>Trash</span>
              </button>
            </nav>
          </>
        )}
        <div className={styles.content}>{body}</div>
      </div>

      {!trash && !search && listing && (
        <div className={styles.status} aria-live="polite">
          {plural(entries.length, 'item')}
          {sel.size > 0 && ` · ${sel.size} selected`}
          {clip.op && ` · ${plural(clip.paths.length, 'item')} on the clipboard (${clip.op})`}
        </div>
      )}

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />
      )}
      {dialog?.kind === 'new' && (
        <NameDialog
          title={dialog.dir ? 'New folder' : 'New file'}
          confirmLabel="Create"
          taken={new Set(listing?.entries.map((e) => e.name))}
          onSubmit={(n) => void create(n, dialog.dir)}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'props' && (
        <PropertiesDialog
          path={dialog.path}
          signal={signal}
          onClose={closeDialog}
          onChanged={reload}
        />
      )}
      {conflict.element}
    </div>
  );
}
