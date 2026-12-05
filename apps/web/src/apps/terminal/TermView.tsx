import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import type { TermServerControl, TermClientControl } from '@deck/shared';
import { api, ApiError, enc, wsUrl } from '../../api/client';
import { useAuth } from '../../stores/auth';
import { toast } from '../../stores/toasts';
import { useNow } from '../../lib/hooks';
import { arrow, type Arrow } from './keys';
import styles from './Terminal.module.css';

export interface TermHandle {
  /** Sends input as if typed (goes through the sticky-modifier transform). */
  input(data: string): void;
  arrow(dir: Arrow): void;
  focus(): void;
}

type Status =
  | { kind: 'connecting' }
  | { kind: 'open' }
  | { kind: 'waiting'; at: number }
  | { kind: 'expired' }
  | { kind: 'ended'; reason: string };

const css = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** xterm needs resolved colours; they come from the theme tokens (ADR-0012). */
export function readTheme(): ITheme {
  return {
    background: css('--c-surface-1'),
    foreground: css('--c-text'),
    cursor: css('--c-accent'),
    cursorAccent: css('--c-surface-1'),
    selectionBackground: css('--c-selection'),
    red: css('--c-danger'),
    green: css('--c-ok'),
    yellow: css('--c-warn'),
    cyan: css('--c-accent'),
    brightBlack: css('--c-text-faint'),
    // xterm's default white is invisible on the light theme's white background.
    white: css('--c-text-muted'),
    brightWhite: css('--c-text'),
  };
}

const searchOptions = (): ISearchOptions => ({
  decorations: {
    matchBackground: css('--c-surface-3'),
    matchBorder: css('--c-accent'),
    matchOverviewRuler: css('--c-accent'),
    activeMatchBackground: css('--c-surface-3'),
    activeMatchBorder: css('--c-warn'),
    activeMatchColorOverviewRuler: css('--c-warn'),
  },
});

const PING_MS = 30_000;
const backoff = (attempt: number) => Math.min(30_000, 1000 * 2 ** attempt);
const encoder = new TextEncoder();

/** One terminal tab: an xterm bound to one server session over a WebSocket (ADR-0008). */
export function TermView(props: {
  id: string;
  /** Ticket from POST /api/term; later connects fetch a fresh one. */
  ticket?: string;
  visible: boolean;
  theme: ITheme;
  fontSize: number;
  signal: AbortSignal;
  transform: (data: string) => string;
  onZoom: (step: 1 | -1 | 0) => void;
  onReady: (persistent: boolean) => void;
  onNew: () => void;
  onClose: () => void;
  ref?: Ref<TermHandle>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<() => void>(() => undefined);
  const sendRef = useRef<(data: string) => void>(() => undefined);
  const reconnectRef = useRef<() => void>(() => undefined);
  const searchRef = useRef<SearchAddon | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'connecting' });
  const [find, setFind] = useState<{ q: string; index: number; count: number } | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  // Latest props for long-lived listeners created once per session.
  const live = useRef(props);
  live.current = props;

  useImperativeHandle(props.ref, () => ({
    input: (d) => sendRef.current(d),
    arrow: (dir) =>
      sendRef.current(arrow(dir, termRef.current?.modes.applicationCursorKeysMode ?? false)),
    focus: () => termRef.current?.focus(),
  }));

  useEffect(() => {
    const el = host.current!;
    const { id, signal } = live.current;
    let ticket = live.current.ticket;
    const fontFamily = css('--font-mono');
    const term = new Terminal({
      allowProposedApi: true, // unicode11
      scrollback: 10_000,
      fontFamily,
      fontSize: live.current.fontSize,
      theme: live.current.theme,
      cursorBlink: true,
      macOptionIsMeta: true,
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(
      new WebLinksAddon((_e, uri) => window.open(uri, '_blank', 'noopener,noreferrer')),
    );
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    termRef.current = term;
    searchRef.current = search;
    search.onDidChangeResults((r) =>
      setFind((f) => f && { ...f, index: r.resultIndex, count: r.resultCount }),
    );

    let ws: WebSocket | null = null;
    let stopped = false;
    let ended = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;

    const control = (m: TermClientControl) =>
      ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));
    const sendBytes = (b: Uint8Array<ArrayBuffer>) =>
      ws?.readyState === WebSocket.OPEN && ws.send(b);
    sendRef.current = (d) => sendBytes(encoder.encode(live.current.transform(d)));

    const doFit = () => {
      // Hidden tabs and minimized windows measure 0: keep the old size.
      if (!stopped && el.clientWidth > 0 && el.clientHeight > 0) fit.fit();
    };
    fitRef.current = doFit;

    const schedule = () => {
      const delay = backoff(attempt++);
      setStatus({ kind: 'waiting', at: Date.now() + delay });
      retry = setTimeout(connect, delay);
    };

    async function connect() {
      clearTimeout(retry);
      if (stopped || ended) return;
      setStatus({ kind: 'connecting' });
      let t = ticket;
      ticket = undefined;
      if (!t) {
        try {
          t = (await api<{ ticket: string }>(`/api/term/${id}/ticket`, { method: 'POST', signal }))
            .ticket;
        } catch (err) {
          if (stopped || (err as Error).name === 'AbortError') return;
          if (err instanceof ApiError && err.status === 404) {
            ended = true;
            setStatus({ kind: 'ended', reason: 'This session no longer exists on the server.' });
          } else if (err instanceof ApiError && err.status === 401) {
            setStatus({ kind: 'expired' }); // the client already locked the UI
          } else schedule();
          return;
        }
        if (stopped) return;
      }
      const s = new WebSocket(
        wsUrl(`/api/term/${id}?ticket=${enc(t)}&cols=${term.cols}&rows=${term.rows}`),
      );
      s.binaryType = 'arraybuffer';
      ws = s;
      s.onmessage = (e) => {
        if (typeof e.data !== 'string') {
          term.write(new Uint8Array(e.data as ArrayBuffer));
          return;
        }
        let m: TermServerControl;
        try {
          m = JSON.parse(e.data) as TermServerControl;
        } catch {
          return;
        }
        if (m.t === 'ready') {
          attempt = 0;
          setStatus({ kind: 'open' });
          live.current.onReady(m.persistent);
          doFit();
          control({ t: 'resize', cols: term.cols, rows: term.rows });
          clearInterval(ping);
          // Keeps proxies from closing an idle socket; the server answers with pong.
          ping = setInterval(() => control({ t: 'ping' }), PING_MS);
        } else if (m.t === 'notice') {
          if (m.message.includes('tmux')) return; // shown as the app's notice line instead
          toast.info(m.message);
        } else if (m.t === 'exit') {
          ended = true;
          setStatus({ kind: 'ended', reason: m.reason });
        }
      };
      s.onclose = (e) => {
        if (ws !== s) return;
        ws = null;
        clearInterval(ping);
        if (stopped || ended) return;
        if (e.code === 4401) {
          setStatus({ kind: 'expired' });
          void useAuth.getState().refresh();
          return;
        }
        schedule();
      };
    }

    reconnectRef.current = () => {
      attempt = 0;
      void connect();
    };

    term.onData((d) => sendRef.current(d));
    term.onBinary((d) => sendBytes(Uint8Array.from(d, (c) => c.charCodeAt(0) & 0xff)));
    term.onResize(({ cols, rows }) => control({ t: 'resize', cols, rows }));
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && e.shiftKey && k === 'c') {
        e.preventDefault();
        const sel = term.getSelection();
        if (sel) navigator.clipboard.writeText(sel).catch(() => toast.error('Copy failed.'));
        return false;
      }
      if (mod && e.shiftKey && k === 'v') {
        e.preventDefault();
        navigator.clipboard
          .readText()
          .then((txt) => term.paste(txt))
          .catch(() => toast.info('Clipboard access was refused. Use your browser’s paste.'));
        return false;
      }
      if (mod && e.shiftKey && k === 'f') {
        e.preventDefault();
        setFind((f) => f ?? { q: '', index: -1, count: 0 });
        setTimeout(() => findInput.current?.select());
        return false;
      }
      if (mod && !e.shiftKey && !e.altKey && ['=', '+', '-', '0'].includes(e.key)) {
        e.preventDefault(); // instead of browser page zoom
        live.current.onZoom(e.key === '0' ? 0 : e.key === '-' ? -1 : 1);
        return false;
      }
      // Ctrl+K is kill-line in the shell: do not let the desktop's palette shortcut take it.
      if (e.ctrlKey && !e.metaKey && k === 'k') e.stopPropagation();
      return true;
    });

    const ro = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(doFit, 60);
    });

    const shutdown = () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(retry);
      clearTimeout(resizeTimer);
      clearInterval(ping);
      ro.disconnect();
      ws?.close(1000, 'detach');
      ws = null;
      term.dispose();
      termRef.current = null;
      searchRef.current = null;
    };
    signal.addEventListener('abort', shutdown);

    // Measure cells with the real font, not a fallback.
    void document.fonts
      .load(`${live.current.fontSize}px ${fontFamily}`)
      .catch(() => undefined)
      .then(() => {
        if (stopped) return;
        term.open(el);
        try {
          const gl = new WebglAddon();
          gl.onContextLoss(() => gl.dispose()); // falls back to the DOM renderer
          term.loadAddon(gl);
        } catch {
          /* no WebGL: xterm's DOM renderer stays */
        }
        doFit();
        ro.observe(el);
        if (live.current.visible) term.focus();
        void connect();
      });

    return () => {
      signal.removeEventListener('abort', shutdown);
      shutdown();
    };
  }, []);

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = props.theme;
  }, [props.theme]);

  useEffect(() => {
    if (!termRef.current) return;
    termRef.current.options.fontSize = props.fontSize;
    fitRef.current();
  }, [props.fontSize]);

  useEffect(() => {
    if (!props.visible) return;
    fitRef.current();
    termRef.current?.focus();
  }, [props.visible]);

  const runFind = (q: string, back = false) => {
    const s = searchRef.current;
    if (!s) return;
    if (!q) return s.clearDecorations();
    if (back) s.findPrevious(q, searchOptions());
    else s.findNext(q, searchOptions());
  };
  const closeFind = () => {
    searchRef.current?.clearDecorations();
    setFind(null);
    termRef.current?.focus();
  };

  return (
    <div className={styles.view}>
      {find && (
        <div className={styles.find} role="search">
          <input
            ref={findInput}
            className="input"
            aria-label="Find in terminal"
            placeholder="Find"
            value={find.q}
            autoFocus
            onChange={(e) => {
              setFind({ ...find, q: e.target.value });
              runFind(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                runFind(find.q, e.shiftKey);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                closeFind();
              }
            }}
          />
          <span className={`muted ${styles.count}`} aria-live="polite">
            {find.q ? (find.count ? `${find.index + 1}/${find.count}` : 'No results') : ''}
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Previous match"
            onClick={() => runFind(find.q, true)}
          >
            <ChevronUp size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Next match"
            onClick={() => runFind(find.q)}
          >
            <ChevronDown size={16} aria-hidden />
          </button>
          <button type="button" className="icon-btn" aria-label="Close find" onClick={closeFind}>
            <X size={16} aria-hidden />
          </button>
        </div>
      )}
      <div ref={host} className={styles.xterm} />
      {status.kind !== 'open' && (
        <Overlay
          status={status}
          onReconnect={() => reconnectRef.current()}
          onNew={props.onNew}
          onClose={props.onClose}
        />
      )}
    </div>
  );
}

function Overlay(props: {
  status: Exclude<Status, { kind: 'open' }>;
  onReconnect: () => void;
  onNew: () => void;
  onClose: () => void;
}) {
  const s = props.status;
  if (s.kind === 'connecting')
    return (
      <div className={`${styles.overlay} ${styles.quiet}`} role="status">
        Connecting…
      </div>
    );
  return (
    <div className={styles.overlay} role="status">
      <div className={styles.card}>
        {s.kind === 'waiting' && <Waiting at={s.at} />}
        {s.kind === 'expired' && <p>Your Deck session ended. Unlock Deck, then reconnect.</p>}
        {s.kind === 'ended' && (
          <p>
            <strong>Session ended.</strong> {s.reason}
          </p>
        )}
        <div className={styles.actions}>
          {s.kind === 'ended' ? (
            <>
              <button type="button" className="btn" onClick={props.onClose}>
                Close tab
              </button>
              <button type="button" className="btn btn-primary" onClick={props.onNew}>
                New session
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary" onClick={props.onReconnect}>
              Reconnect now
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Waiting({ at }: { at: number }) {
  const now = useNow(500);
  return <p>Disconnected — reconnecting in {Math.max(0, Math.ceil((at - now) / 1000))} s</p>;
}
