import { useEffect, useReducer, useRef, useState } from 'react';
import { Download, FileText, Replace, Save, Search, WrapText, X } from 'lucide-react';
import { openSearchPanel } from '@codemirror/search';
import type { EditorState, Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { baseName, type TextResponse } from '@deck/shared';
import { ApiError, api, download, enc, rawUrl } from '../../api/client';
import { formatBytes } from '../../lib/format';
import { ConfirmDialog, Dialog } from '../../shell/Dialog';
import { useAuth } from '../../stores/auth';
import { toast } from '../../stores/toasts';
import { wm } from '../../wm/store';
import type { AppProps } from '../types';
import { lineDiff, type DiffLine } from './diff';
import { langFor } from './languages';
import { createState, fontConf, fontExt, langConf, wrapConf, wrapExt } from './setup';
import styles from './Editor.module.css';

interface Tab {
  path: string;
  status: 'loading' | 'ready' | 'error';
  error: { message: string; canDownload: boolean } | null;
  /** Snapshot; while the tab is shown, the live state is `view.state`. */
  state: EditorState | null;
  /** Document as last loaded or saved. */
  saved: Text | null;
  etag: string;
  size: number;
  lang: string;
  dirty: boolean;
  /** The last save answered 403. */
  readOnly: boolean;
  saving: boolean;
}

interface Props {
  path?: string;
  seq?: number;
  tabs?: string[];
  active?: string | null;
}

const textUrl = (path: string) => `/api/fs/text?path=${enc(path)}`;

function showState(v: EditorView, s: EditorState, wrap: boolean, font: number) {
  v.setState(s);
  v.dispatch({
    effects: [wrapConf.reconfigure(wrapExt(wrap)), fontConf.reconfigure(fontExt(font))],
  });
}

/**
 * Text editor (ADR-0006, ADR-0012): CodeMirror 6 tabs, lazy language packs, save with
 * If-Match and a conflict dialog on 412.
 */
export default function EditorApp({ win, active, mobile, signal }: AppProps) {
  const p = win.props as Props;
  const fontSize = useAuth((s) => s.state?.settings.fontSize ?? 13);
  const maxEdit = useAuth((s) => s.state?.maxEditBytes ?? 2 * 1024 * 1024);
  const tabs = useRef(new Map<string, Tab>());
  const [order, setOrder] = useState<string[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [wrap, setWrap] = useState(false);
  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [conflict, setConflict] = useState<{ path: string; diff: DiffLine[] | null } | null>(null);
  const [closing, setClosing] = useState<{ path: string } | 'window' | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  /** Path whose state is in the view. */
  const shown = useRef<string | null>(null);
  const settings = useRef({ wrap, fontSize, maxEdit });
  settings.current = { wrap, fontSize, maxEdit };

  const cur = current ? tabs.current.get(current) : undefined;
  const ready = cur?.status === 'ready';
  const anyDirty = order.some((path) => tabs.current.get(path)?.dirty);
  const dirtyRef = useRef(anyDirty);
  dirtyRef.current = anyDirty;

  // One view for all tabs; tabs swap EditorStates in and out.
  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      dispatchTransactions(trs, v) {
        v.update(trs);
        const t = shown.current ? tabs.current.get(shown.current) : undefined;
        if (!t) return;
        if (trs.some((tr) => tr.docChanged)) {
          const dirty = !v.state.doc.eq(t.saved!);
          if (dirty !== t.dirty) {
            t.dirty = dirty;
            rerender();
          }
        }
        const head = v.state.selection.main.head;
        const line = v.state.doc.lineAt(head);
        setCursor({ line: line.number, col: head - line.from + 1 });
      },
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
      shown.current = null;
    };
  }, []);

  useEffect(() => {
    const v = view.current;
    if (!v || shown.current === current) return;
    const prev = shown.current ? tabs.current.get(shown.current) : undefined;
    if (prev) prev.state = v.state;
    const t = current ? tabs.current.get(current) : undefined;
    if (t?.state && ready) {
      showState(v, t.state, settings.current.wrap, settings.current.fontSize);
      shown.current = t.path;
      v.focus();
    } else {
      shown.current = null;
    }
  }, [current, ready]);

  useEffect(() => {
    view.current?.dispatch({
      effects: [wrapConf.reconfigure(wrapExt(wrap)), fontConf.reconfigure(fontExt(fontSize))],
    });
  }, [wrap, fontSize]);

  useEffect(() => {
    if (active && shown.current) view.current?.focus();
  }, [active]);

  async function load(path: string) {
    const t = tabs.current.get(path)!;
    const lang = langFor(path);
    try {
      const [r, ext] = await Promise.all([
        api<TextResponse>(textUrl(path), { signal }),
        lang ? lang.load().catch(() => []) : [],
      ]);
      if (tabs.current.get(path) !== t) return;
      const { wrap, fontSize } = settings.current;
      t.state = createState(r.content, { lang: ext, wrap, fontSize });
      Object.assign(t, {
        status: 'ready',
        error: null,
        saved: t.state.doc,
        etag: r.etag,
        size: r.size,
        lang: lang?.label ?? 'Plain text',
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      const status = err instanceof ApiError ? err.status : 0;
      t.status = 'error';
      t.error =
        status === 413
          ? {
              message: `This file is larger than the ${formatBytes(settings.current.maxEdit)} edit limit.`,
              canDownload: true,
            }
          : status === 415
            ? { message: `${(err as Error).message}. It cannot be edited here.`, canDownload: true }
            : { message: (err as Error).message, canDownload: false };
    }
    rerender();
  }

  function openTab(path: string) {
    if (!tabs.current.has(path)) {
      tabs.current.set(path, {
        path,
        status: 'loading',
        error: null,
        state: null,
        saved: null,
        etag: '',
        size: 0,
        lang: '',
        dirty: false,
        readOnly: false,
        saving: false,
      });
      setOrder((o) => [...o, path]);
      void load(path);
    }
    setCurrent(path);
  }

  function retry(t: Tab) {
    t.status = 'loading';
    rerender();
    void load(t.path);
  }

  function closeTab(path: string, force = false) {
    const t = tabs.current.get(path);
    if (!t) return;
    if (t.dirty && !force) return setClosing({ path });
    if (shown.current === path) shown.current = null;
    tabs.current.delete(path);
    const next = order.filter((x) => x !== path);
    setOrder(next);
    if (current === path) setCurrent(next[Math.min(order.indexOf(path), next.length - 1)] ?? null);
  }

  /** Live state of a ready tab. */
  const liveState = (t: Tab) =>
    shown.current === t.path && view.current ? view.current.state : t.state!;

  async function save(path: string, etag?: string) {
    const t = tabs.current.get(path);
    if (!t || t.status !== 'ready' || t.saving) return;
    const doc = liveState(t).doc;
    const content = doc.toString();
    t.saving = true;
    rerender();
    try {
      const r = await api<{ etag: string }>(textUrl(path), {
        method: 'PUT',
        json: { content },
        headers: { 'If-Match': etag ?? t.etag },
        signal,
      });
      t.etag = r.etag;
      t.saved = doc;
      t.size = new TextEncoder().encode(content).length;
      t.readOnly = false;
      t.dirty = !liveState(t).doc.eq(doc);
    } catch (err) {
      if (err instanceof ApiError && err.status === 412) setConflict({ path, diff: null });
      else if (err instanceof ApiError && err.status === 403 && err.code !== 'sudo_cancelled')
        t.readOnly = true;
      else toast.fail(err);
    } finally {
      t.saving = false;
      rerender();
    }
  }

  async function resolveConflict(action: 'overwrite' | 'reload' | 'compare') {
    if (!conflict) return;
    const t = tabs.current.get(conflict.path);
    if (!t || t.status !== 'ready') return setConflict(null);
    try {
      const r = await api<TextResponse>(textUrl(t.path), { signal });
      if (action === 'compare') {
        setConflict({ path: t.path, diff: lineDiff(r.content, liveState(t).doc.toString()) });
        return;
      }
      setConflict(null);
      if (action === 'overwrite') {
        await save(t.path, r.etag);
        return;
      }
      const { wrap, fontSize } = settings.current;
      t.state = createState(r.content, {
        lang: langConf.get(liveState(t)) ?? [],
        wrap,
        fontSize,
      });
      Object.assign(t, { saved: t.state.doc, etag: r.etag, size: r.size, dirty: false });
      if (shown.current === t.path && view.current)
        showState(view.current, t.state, wrap, fontSize);
      rerender();
    } catch (err) {
      toast.fail(err);
    }
  }

  // Restore saved tabs once; afterwards every new `seq` opens or focuses `path`.
  const lastSeq = useRef(p.tabs ? p.seq : undefined);
  useEffect(() => {
    for (const path of p.tabs ?? []) openTab(path);
    if (p.active && p.tabs?.includes(p.active)) setCurrent(p.active);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (p.path && p.seq !== lastSeq.current) {
      lastSeq.current = p.seq;
      openTab(p.path);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.path, p.seq]);

  useEffect(() => {
    wm.setProps(win.id, { tabs: order, active: current });
  }, [win.id, order, current]);

  useEffect(() => {
    wm.setTitle(
      win.id,
      current ? `${cur?.dirty ? '• ' : ''}${baseName(current)} — Text Editor` : 'Text Editor',
    );
  }, [win.id, current, cur?.dirty]);

  useEffect(() => {
    if (!anyDirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [anyDirty]);

  // Closing the window with unsaved changes asks first (close guard, see wm/store.ts).
  useEffect(() => {
    wm.setCloseGuard(win.id, () => {
      if (!dirtyRef.current) return true;
      setClosing('window');
      return false;
    });
    return () => wm.setCloseGuard(win.id, null);
  }, [win.id]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (current) void save(current);
    }
  };

  const search = (replace: boolean) => {
    const v = view.current;
    if (!v || !shown.current) return;
    openSearchPanel(v);
    if (replace) v.dom.querySelector<HTMLInputElement>('.cm-search input[name=replace]')?.focus();
  };

  return (
    <div
      ref={root}
      className={`${styles.root} ${mobile ? styles.mobile : ''}`}
      onKeyDown={onKeyDown}
    >
      <div className={styles.bar}>
        <div className={styles.tabs} role="tablist" aria-label="Open files">
          {order.map((path) => {
            const t = tabs.current.get(path)!;
            const name = baseName(path);
            return (
              <div
                key={path}
                className={`${styles.tab} ${path === current ? styles.current : ''}`}
                title={path}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={path === current}
                  className={styles.tabLabel}
                  onClick={() => setCurrent(path)}
                  onAuxClick={(e) => e.button === 1 && closeTab(path)}
                >
                  <span className={styles.tabName}>{name}</span>
                  {t.dirty && (
                    <span className={styles.dot} aria-label="unsaved changes" role="img" />
                  )}
                </button>
                <button
                  type="button"
                  className={`icon-btn ${styles.tabClose}`}
                  aria-label={`Close ${name}`}
                  onClick={() => closeTab(path)}
                >
                  <X size={13} aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className="icon-btn"
            aria-label="Save"
            title="Save (Ctrl/Cmd+S)"
            disabled={!ready || !cur?.dirty || cur.saving}
            onClick={() => current && void save(current)}
          >
            <Save size={15} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Find"
            title="Find (Ctrl/Cmd+F)"
            disabled={!ready}
            onClick={() => search(false)}
          >
            <Search size={15} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Replace"
            title="Replace (Ctrl/Cmd+H)"
            disabled={!ready}
            onClick={() => search(true)}
          >
            <Replace size={15} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Wrap lines"
            title="Wrap lines"
            aria-pressed={wrap}
            onClick={() => setWrap((w) => !w)}
          >
            <WrapText size={15} aria-hidden />
          </button>
        </div>
      </div>

      {cur?.readOnly && (
        <div className={styles.notice} role="status">
          Saving was refused: you do not have permission to write this file. Your changes stay here
          until you close the tab.
        </div>
      )}

      <div className={styles.body}>
        <div ref={host} className={styles.host} hidden={!ready} />
        {!cur && (
          <div className={styles.empty}>
            <FileText size={32} aria-hidden />
            <p className="muted">No file open. Open a text file from Files.</p>
          </div>
        )}
        {cur?.status === 'loading' && (
          <div className={styles.empty}>Loading {baseName(cur.path)}…</div>
        )}
        {cur?.status === 'error' && (
          <div className={styles.empty} role="alert">
            <p>{cur.error?.message}</p>
            {cur.error?.canDownload ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => download(rawUrl(cur.path, true))}
              >
                <Download size={15} aria-hidden /> Download
              </button>
            ) : (
              <button type="button" className="btn" onClick={() => retry(cur)}>
                Retry
              </button>
            )}
          </div>
        )}
      </div>

      {ready && (
        <div className={styles.status} aria-label="Editor status">
          <span>
            Ln {cursor.line}, Col {cursor.col}
          </span>
          <span>{cur.lang}</span>
          <span>UTF-8</span>
          <span>{formatBytes(cur.size)}</span>
          {cur.saving && <span>Saving…</span>}
        </div>
      )}

      {conflict && (
        <Dialog
          title="File changed on the server"
          role="alertdialog"
          width={conflict.diff ? 860 : 460}
          onClose={() => setConflict(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => void resolveConflict('compare')}>
                Compare
              </button>
              <button type="button" className="btn" onClick={() => void resolveConflict('reload')}>
                Reload
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void resolveConflict('overwrite')}
              >
                Overwrite
              </button>
            </>
          }
        >
          <p>
            {baseName(conflict.path)} was changed by something else after you opened it. Overwrite
            replaces the server copy with yours, Reload discards your changes.
          </p>
          {conflict.diff && (
            <>
              <p className="muted">
                Lines marked − are only on the server, lines marked + only in your copy.
              </p>
              <pre className={styles.diff} aria-label="Differences, server versus yours">
                {conflict.diff.map((l, i) => (
                  <div
                    key={i}
                    className={l.op === '+' ? styles.add : l.op === '-' ? styles.del : undefined}
                  >
                    {l.op === '-' ? '−' : l.op} {l.text}
                  </div>
                ))}
              </pre>
            </>
          )}
        </Dialog>
      )}

      {closing && (
        <ConfirmDialog
          title="Discard unsaved changes?"
          message={
            closing === 'window'
              ? 'Some files have unsaved changes. Closing the editor discards them.'
              : `${baseName(closing.path)} has unsaved changes. Closing the tab discards them.`
          }
          confirmLabel="Discard"
          danger
          onCancel={() => setClosing(null)}
          onConfirm={() => {
            setClosing(null);
            if (closing === 'window') wm.close(win.id);
            else closeTab(closing.path, true);
          }}
        />
      )}
    </div>
  );
}
