import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { List, Plus, Power, X } from 'lucide-react';
import { zTermId, type TermCreated, type TermInfo } from '@deck/shared';
import type { AppProps } from '../types';
import { api } from '../../api/client';
import { wm } from '../../wm/store';
import { useAuth } from '../../stores/auth';
import { toast } from '../../stores/toasts';
import { useMediaQuery } from '../../lib/hooks';
import { ConfirmDialog } from '../../shell/Dialog';
import { applyMods, type Mods } from './keys';
import { KeyBar } from './KeyBar';
import { SessionList } from './SessionList';
import { readTheme, TermView, type TermHandle } from './TermView';
import styles from './Terminal.module.css';

interface Tab {
  id: string;
  /** Only for a just-created session; reconnects fetch fresh tickets. */
  ticket?: string;
  /** null until the server says (restored tabs). */
  persistent: boolean | null;
}

const NO_MODS: Mods = { ctrl: false, alt: false };

/** Terminal app (ADR-0008): tabs of tmux-backed shells, session list, mobile key bar. */
export default function TerminalApp({ win, mobile, signal }: AppProps) {
  const [tabs, setTabs] = useState<Tab[]>(() =>
    (Array.isArray(win.props.tabs) ? win.props.tabs : [])
      .filter((id): id is string => zTermId.safeParse(id).success)
      .map((id) => ({ id, persistent: null })),
  );
  const [active, setActive] = useState<string | null>(() =>
    typeof win.props.active === 'string' && tabs.some((t) => t.id === win.props.active)
      ? win.props.active
      : (tabs[0]?.id ?? null),
  );
  const [zoom, setZoom] = useState(() =>
    Number.isInteger(win.props.zoom) ? (win.props.zoom as number) : 0,
  );
  const [mods, setMods] = useState<Mods>(NO_MODS);
  const modsRef = useRef(mods);
  const [showSessions, setShowSessions] = useState(false);
  const [listVersion, setListVersion] = useState(0);
  const [confirmEnd, setConfirmEnd] = useState<string | null>(null);
  const handles = useRef(new Map<string, TermHandle>());
  const root = useRef<HTMLDivElement>(null);
  const theme = useXtermTheme();
  const coarse = useMediaQuery('(pointer: coarse)');
  const showKeys = mobile || coarse;
  const kbInset = useKeyboardInset(root, showKeys);
  const baseSize = useAuth((s) => s.state?.settings.fontSize) ?? 14;
  const fontSize = Math.min(32, Math.max(8, baseSize + zoom));

  useEffect(() => {
    wm.setProps(win.id, { tabs: tabs.map((t) => t.id), active, zoom });
  }, [win.id, tabs, active, zoom]);

  const creating = useRef(false);
  const newTab = useCallback(
    async (replace?: string) => {
      if (creating.current) return;
      creating.current = true;
      try {
        const t = await api<TermCreated>('/api/term', { method: 'POST', json: {}, signal });
        const tab: Tab = { id: t.id, ticket: t.ticket, persistent: t.persistent };
        setTabs((ts) =>
          replace && ts.some((x) => x.id === replace)
            ? ts.map((x) => (x.id === replace ? tab : x))
            : [...ts, tab],
        );
        setActive(t.id);
      } catch (err) {
        toast.fail(err);
      } finally {
        creating.current = false;
      }
    },
    [signal],
  );

  // A fresh window starts with one shell; a restored one reattaches its saved tabs (and
  // does not prompt for sudo if the user had closed them all).
  const started = useRef(false);
  const fresh = !Array.isArray(win.props.tabs);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (fresh) void newTab();
  }, [fresh, newTab]);

  const closeTab = (id: string) => {
    handles.current.delete(id);
    const i = tabs.findIndex((t) => t.id === id);
    const rest = tabs.filter((t) => t.id !== id);
    setTabs((ts) => ts.filter((t) => t.id !== id));
    setActive((a) => (a === id ? (rest[Math.min(i, rest.length - 1)]?.id ?? null) : a));
  };

  const endSession = async (id: string) => {
    setConfirmEnd(null);
    try {
      await api(`/api/term/${id}`, { method: 'DELETE', signal });
      closeTab(id);
      setListVersion((v) => v + 1);
      toast.ok('Session ended.');
    } catch (err) {
      toast.fail(err);
    }
  };

  const attach = (s: TermInfo) => {
    setShowSessions(false);
    if (!tabs.some((t) => t.id === s.id))
      setTabs((ts) => [...ts, { id: s.id, persistent: s.persistent }]);
    setActive(s.id);
  };

  // Sticky modifiers are one-shot: they apply to the next input only.
  const transform = useCallback((d: string) => {
    const m = modsRef.current;
    if (!m.ctrl && !m.alt) return d;
    modsRef.current = NO_MODS;
    setMods(NO_MODS);
    return applyMods(d, m);
  }, []);
  const toggleMod = (k: keyof Mods) => {
    modsRef.current = { ...modsRef.current, [k]: !modsRef.current[k] };
    setMods(modsRef.current);
  };
  const onZoom = useCallback((step: 1 | -1 | 0) => setZoom((z) => (step === 0 ? 0 : z + step)), []);

  const current = tabs.find((t) => t.id === active);
  const handle = () => (active ? handles.current.get(active) : undefined);

  const onTabKey = (e: React.KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === active);
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d || i < 0 || tabs.length < 2) return;
    e.preventDefault();
    const next = tabs[(i + d + tabs.length) % tabs.length]!;
    setActive(next.id);
    document.getElementById(`${win.id}-tab-${next.id}`)?.focus();
  };

  return (
    <div
      ref={root}
      className={`${styles.root} ${mobile ? styles.mobile : ''}`}
      style={kbInset ? { paddingBottom: kbInset } : undefined}
    >
      <div className={styles.bar}>
        <div className={styles.tabs} role="tablist" aria-label="Terminal tabs" onKeyDown={onTabKey}>
          {tabs.map((t) => (
            <div key={t.id} className={styles.tab} data-active={t.id === active || undefined}>
              <button
                id={`${win.id}-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={t.id === active}
                aria-controls={`${win.id}-panel-${t.id}`}
                tabIndex={t.id === active ? 0 : -1}
                className={`mono ${styles.tabLabel}`}
                onClick={() => setActive(t.id)}
              >
                {t.id.slice(0, 6)}
              </button>
              <button
                type="button"
                className={`icon-btn ${styles.tabClose}`}
                aria-label={
                  t.persistent === false
                    ? `Close tab ${t.id} (ends the shell)`
                    : `Close tab ${t.id} (session keeps running)`
                }
                title={t.persistent === false ? 'Close (ends the shell)' : 'Close (detach)'}
                onClick={() => closeTab(t.id)}
              >
                <X size={14} aria-hidden />
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="New terminal"
          title="New terminal"
          onClick={() => void newTab()}
        >
          <Plus size={16} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Sessions"
          title="Sessions"
          onClick={() => setShowSessions(true)}
        >
          <List size={16} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close tab and end session"
          title="Close tab and end session"
          disabled={!current}
          onClick={() => current && setConfirmEnd(current.id)}
        >
          <Power size={16} aria-hidden />
        </button>
      </div>
      {current?.persistent === false && (
        <div className={styles.notice} role="note">
          tmux is not installed on the server: this shell ends when you close the tab or the
          connection drops.
        </div>
      )}
      <div className={styles.stack}>
        {tabs.map((t) => (
          <div
            key={t.id}
            id={`${win.id}-panel-${t.id}`}
            role="tabpanel"
            aria-labelledby={`${win.id}-tab-${t.id}`}
            className={styles.panel}
            hidden={t.id !== active}
          >
            <TermView
              ref={(h) => {
                if (h) handles.current.set(t.id, h);
              }}
              id={t.id}
              ticket={t.ticket}
              visible={t.id === active}
              theme={theme}
              fontSize={fontSize}
              signal={signal}
              transform={transform}
              onZoom={onZoom}
              onReady={(persistent) =>
                setTabs((ts) => ts.map((x) => (x.id === t.id ? { ...x, persistent } : x)))
              }
              onNew={() => void newTab(t.id)}
              onClose={() => closeTab(t.id)}
            />
          </div>
        ))}
        {tabs.length === 0 && (
          <div className={styles.empty}>
            <p className="muted">No open terminal.</p>
            <div className={styles.actions}>
              <button type="button" className="btn" onClick={() => setShowSessions(true)}>
                Sessions
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void newTab()}>
                New terminal
              </button>
            </div>
          </div>
        )}
      </div>
      {showKeys && current && (
        <KeyBar
          mods={mods}
          onToggle={toggleMod}
          onInput={(d) => handle()?.input(d)}
          onArrow={(dir) => handle()?.arrow(dir)}
        />
      )}
      {showSessions && (
        <SessionList
          openIds={tabs.map((t) => t.id)}
          version={listVersion}
          signal={signal}
          onOpen={attach}
          onKill={setConfirmEnd}
          onClose={() => setShowSessions(false)}
        />
      )}
      {confirmEnd && (
        <ConfirmDialog
          title="End session?"
          message={
            <>
              Session <span className="mono">{confirmEnd}</span> is stopped on the server, with
              every program running in it. This cannot be undone.
            </>
          }
          confirmLabel="End session"
          danger
          onConfirm={() => void endSession(confirmEnd)}
          onCancel={() => setConfirmEnd(null)}
        />
      )}
    </div>
  );
}

/** Re-reads the xterm colours when the theme attribute or the system scheme changes. */
function useXtermTheme() {
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    const update = () => setTheme(readTheme());
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener('change', update);
    return () => {
      mo.disconnect();
      mq.removeEventListener('change', update);
    };
  }, []);
  return theme;
}

/**
 * Height of the on-screen keyboard over this element. Browsers shrink only the visual
 * viewport when it opens, so the element pads itself to keep the key bar above it.
 */
function useKeyboardInset(el: RefObject<HTMLElement | null>, on: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!on || !vv) return;
    const update = () => {
      const r = el.current?.getBoundingClientRect();
      if (r) setInset(Math.max(0, Math.round(r.bottom - (vv.offsetTop + vv.height))));
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [el, on]);
  return on ? inset : 0;
}
