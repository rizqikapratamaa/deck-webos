import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { isValidName, type FsEntry } from '@deck/shared';
import {
  ArrowDown,
  ArrowUp,
  File,
  FileAudio,
  FileImage,
  FileSymlink,
  FileText,
  FileVideo,
  Folder,
  FolderSymlink,
  Link2,
} from 'lucide-react';
import { enc } from '../../api/client';
import { kindFor } from '../../lib/filetypes';
import { formatBytes, formatDate, modeString } from '../../lib/format';
import { isDir, visibleRange, type Sort, type SortKey } from './logic';
import styles from './Files.module.css';

export function TypeIcon({ entry, size }: { entry: FsEntry; size: number }) {
  const link = entry.type === 'symlink';
  const Icon = isDir(entry)
    ? link
      ? FolderSymlink
      : Folder
    : link
      ? FileSymlink
      : ({
          image: FileImage,
          'image-unsupported': FileImage,
          video: FileVideo,
          audio: FileAudio,
          text: FileText,
        }[kindFor(entry) as string] ?? File);
  return (
    <Icon size={size} aria-hidden className={isDir(entry) ? styles.dirIcon : styles.fileIcon} />
  );
}

/** Thumbnail loaded once the tile scrolls into view; 204 (no thumbnail) falls back to the icon. */
function Thumb({ entry, px }: { entry: FsEntry; px: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);
  const [failed, setFailed] = useState(false);
  const kind = kindFor(entry);
  const want = kind === 'image' || kind === 'image-unsupported';
  useEffect(() => {
    if (!want || !ref.current) return;
    const io = new IntersectionObserver(([x]) => {
      if (x?.isIntersecting) {
        setShow(true);
        io.disconnect();
      }
    });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [want]);
  return (
    <div ref={ref} className={styles.thumb}>
      {want && show && !failed ? (
        <img
          src={`/api/fs/thumb?path=${enc(entry.path)}&size=${px}&m=${entry.mtime}`}
          alt=""
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <TypeIcon entry={entry} size={44} />
      )}
    </div>
  );
}

function RenameInput(props: {
  name: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const [v, setV] = useState(props.name);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.focus();
    const dot = props.name.lastIndexOf('.');
    el.setSelectionRange(0, dot > 0 ? dot : props.name.length);
  }, [props.name]);
  const ok = isValidName(v);
  return (
    <input
      ref={ref}
      className={`input ${styles.rename}`}
      value={v}
      aria-label="New name"
      aria-invalid={!ok}
      title={ok ? undefined : 'Names cannot be empty, "." or "..", or contain "/".'}
      spellCheck={false}
      onChange={(e) => setV(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={props.onCancel}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && ok) props.onCommit(v);
        else if (e.key === 'Escape') props.onCancel();
      }}
    />
  );
}

export interface EntryViewProps {
  entries: FsEntry[];
  view: 'list' | 'icons';
  mobile: boolean;
  selected: Set<string>;
  cut: Set<string>;
  focus: number;
  renaming: string | null;
  dropOn: string | null;
  sort: Sort;
  label: string;
  onSort: (k: SortKey) => void;
  onMove: (i: number, extend: boolean) => void;
  onItemClick: (i: number, e: React.MouseEvent) => void;
  onItemOpen: (i: number) => void;
  onRename: (e: FsEntry, name: string) => void;
  onRenameCancel: () => void;
  onDragStartItem: (i: number, e: React.DragEvent) => void;
  onDragOverItem: (i: number, e: React.DragEvent) => void;
  onDropItem: (i: number, e: React.DragEvent) => void;
  onDragLeaveItem: () => void;
  empty: React.ReactNode;
}

const COLS: [SortKey, string][] = [
  ['name', 'Name'],
  ['size', 'Size'],
  ['mtime', 'Modified'],
  ['mode', 'Mode'],
];

/** Windowed list / icon grid: fixed row height, only visible rows are in the DOM. */
export function EntryView(p: EntryViewProps) {
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const listbox = useRef<HTMLDivElement>(null);
  const wasRenaming = useRef(p.renaming);
  const [box, setBox] = useState({ top: 0, h: 0, w: 0 });
  const list = p.view === 'list';
  const rowH = list ? (p.mobile ? 44 : 28) : p.mobile ? 128 : 120;
  const headH = list ? (p.mobile ? 40 : 28) : 0;
  const tileW = p.mobile ? 104 : 112;
  const cols = list ? 1 : Math.max(1, Math.floor((box.w - 16) / tileW));
  const rows = Math.ceil(p.entries.length / cols);
  const px = window.devicePixelRatio > 1 ? 256 : 128;

  useLayoutEffect(() => {
    const el = scroller.current!;
    const measure = () => setBox({ top: el.scrollTop, h: el.clientHeight, w: el.clientWidth });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the focused item on screen when it moves by keyboard.
  useEffect(() => {
    const el = scroller.current;
    if (!el || p.focus < 0) return;
    const top = Math.floor(p.focus / cols) * rowH;
    const viewH = el.clientHeight - headH;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + rowH > el.scrollTop + viewH) el.scrollTop = top + rowH - viewH;
  }, [p.focus, cols, rowH, headH]);

  // Give keyboard focus back to the list when inline rename ends.
  useEffect(() => {
    if (wasRenaming.current && !p.renaming) listbox.current?.focus({ preventScroll: true });
    wasRenaming.current = p.renaming;
  }, [p.renaming]);

  const [r0, r1] = visibleRange(Math.max(0, box.top - headH), box.h, rowH, rows);
  const first = r0 * cols;
  const last = Math.min(p.entries.length, r1 * cols);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.ctrlKey || p.entries.length === 0) return;
    const n = p.entries.length;
    const page = Math.max(1, Math.floor(box.h / rowH) - 1) * cols;
    const f = Math.max(0, p.focus);
    const to = {
      ArrowDown: f + cols,
      ArrowUp: f - cols,
      ArrowRight: list ? f : f + 1,
      ArrowLeft: list ? f : f - 1,
      Home: 0,
      End: n - 1,
      PageDown: f + page,
      PageUp: f - page,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    p.onMove(Math.min(n - 1, Math.max(0, to)), e.shiftKey);
  };

  const items = [];
  for (let i = first; i < last; i++) {
    const e = p.entries[i]!;
    const sel = p.selected.has(e.name);
    const cls = [
      list ? styles.row : styles.tile,
      sel ? styles.sel : '',
      i === p.focus ? styles.focus : '',
      p.cut.has(e.path) ? styles.cut : '',
      p.dropOn === e.name ? styles.dropOn : '',
    ].join(' ');
    const style = list
      ? { top: i * rowH, height: rowH }
      : {
          // 8 px gutter on the left, 4 px margin around each tile (CSS).
          top: Math.floor(i / cols) * rowH,
          left: 8 + (i % cols) * tileW,
          width: tileW - 8,
          height: rowH - 8,
        };
    const name =
      p.renaming === e.name ? (
        <RenameInput name={e.name} onCommit={(n) => p.onRename(e, n)} onCancel={p.onRenameCancel} />
      ) : (
        <span className={styles.name} title={e.target ? `${e.name} → ${e.target}` : e.name}>
          {e.name}
        </span>
      );
    const link = e.type === 'symlink' && (
      <Link2
        size={12}
        className={e.targetType ? styles.link : styles.broken}
        aria-label={
          e.targetType ? `symlink to ${e.target}` : `broken or outside symlink to ${e.target}`
        }
      />
    );
    items.push(
      <div
        key={e.path}
        id={`${id}-${i}`}
        role="option"
        aria-selected={sel}
        data-idx={i}
        className={cls}
        style={style}
        draggable={p.renaming !== e.name}
        onClick={(ev) => p.onItemClick(i, ev)}
        onDoubleClick={() => p.onItemOpen(i)}
        onDragStart={(ev) => p.onDragStartItem(i, ev)}
        onDragOver={(ev) => p.onDragOverItem(i, ev)}
        onDragLeave={p.onDragLeaveItem}
        onDrop={(ev) => p.onDropItem(i, ev)}
      >
        {list ? (
          <>
            <span className={styles.cName}>
              <TypeIcon entry={e} size={16} />
              {name}
              {link}
            </span>
            <span className={styles.cSize}>{isDir(e) ? '—' : formatBytes(e.size)}</span>
            <span className={styles.cDate}>{formatDate(e.mtime)}</span>
            <span className={`${styles.cMode} mono`}>{modeString(e.mode)}</span>
          </>
        ) : (
          <>
            <Thumb entry={e} px={px} />
            <span className={styles.tileName}>
              {link}
              {name}
            </span>
          </>
        )}
      </div>,
    );
  }

  return (
    <div
      ref={scroller}
      className={styles.scroller}
      onScroll={(e) => {
        const el = e.currentTarget;
        setBox((b) => (b.top === el.scrollTop ? b : { ...b, top: el.scrollTop }));
      }}
    >
      {list && (
        <div className={styles.head} role="presentation" style={{ height: headH }}>
          {COLS.map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`${styles.hcell} ${styles[`c${label === 'Modified' ? 'Date' : label}`]}`}
              aria-label={`Sort by ${label.toLowerCase()}${p.sort.key === k ? (p.sort.dir === 1 ? ', ascending' : ', descending') : ''}`}
              onClick={() => p.onSort(k)}
            >
              {label}
              {p.sort.key === k &&
                (p.sort.dir === 1 ? (
                  <ArrowUp size={12} aria-hidden />
                ) : (
                  <ArrowDown size={12} aria-hidden />
                ))}
            </button>
          ))}
        </div>
      )}
      <div
        ref={listbox}
        role="listbox"
        aria-label={p.label}
        aria-multiselectable
        aria-activedescendant={p.focus >= first && p.focus < last ? `${id}-${p.focus}` : undefined}
        tabIndex={0}
        data-autofocus
        className={styles.canvas}
        style={{ height: Math.max(rows * rowH, box.h - headH) }}
        onKeyDown={onKey}
      >
        {items}
        {p.entries.length === 0 && p.empty}
      </div>
    </div>
  );
}
