import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { APPS } from '../apps/registry';
import { MOBILE_QUERY, useIsMobile } from '../lib/hooks';
import { useAuth } from '../stores/auth';
import { useWm, wm } from '../wm/store';
import { CommandPalette } from './CommandPalette';
import { DesktopIcons } from './DesktopIcons';
import { Dock } from './Dock';
import { MenuBar } from './MenuBar';
import { Window } from './Window';
import styles from './Desktop.module.css';

/** The unlocked desktop: menu bar, wallpaper, windows, dock (ADR-0012, ADR-0014 for mobile). */
export function Desktop() {
  const mobile = useIsMobile();
  const area = useRef<HTMLDivElement>(null);
  const ids = useWm((s) => s.windows.map((w) => w.id).join(' '));
  const wallpaper = useAuth((s) => s.state?.settings.wallpaper ?? 'grid');
  // A maximized window takes the whole area; the dock then hides until the pointer reaches it.
  const autoHide = useWm((s) => s.windows.some((w) => w.maximized && !w.minimized)) && !mobile;
  const [palette, setPalette] = useState(false);
  const [switcher, setSwitcher] = useState(false);
  const hydrated = useRef(false);

  // Keep the reducer's viewport in sync with the window area.
  useLayoutEffect(() => {
    const el = area.current!;
    const measure = () => {
      const r = el.getBoundingClientRect();
      // Mobile windows are full screen; a phone-sized viewport must not shrink the
      // geometry saved for the desktop layout.
      const small = window.matchMedia(MOBILE_QUERY).matches;
      const vp = {
        w: Math.round(small ? Math.max(r.width, 1280) : r.width),
        h: Math.round(small ? Math.max(r.height, 720) : r.height),
      };
      if (!hydrated.current) {
        hydrated.current = true;
        useWm.getState().hydrate(vp);
      } else {
        useWm.getState().dispatch({ type: 'viewport', ...vp });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div
      className={`${styles.desktop} ${mobile ? styles.mobile : ''} ${autoHide ? styles.autoHide : ''}`}
    >
      <div className="wallpaper" data-wallpaper={wallpaper} aria-hidden />
      <MenuBar onPalette={() => setPalette(true)} />
      <div ref={area} className={styles.area}>
        {!mobile && <DesktopIcons />}
        {ids &&
          ids.split(' ').map((id) => <Window key={id} id={id} mobile={mobile} desktopRef={area} />)}
      </div>
      <Dock mobile={mobile} autoHide={autoHide} onSwitcher={() => setSwitcher(true)} />
      {switcher && <Switcher onClose={() => setSwitcher(false)} />}
      {palette && <CommandPalette onClose={() => setPalette(false)} />}
    </div>
  );
}

/** Mobile app switcher: every open window as a card; tap to show, X to close. */
function Switcher({ onClose }: { onClose: () => void }) {
  const windows = useWm((s) => s.windows);
  const sorted = [...windows].sort((a, b) => b.z - a.z);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className={styles.switcher} role="dialog" aria-modal="true" aria-label="Open windows">
      <div className={styles.switcherHead}>
        <strong>Windows</strong>
        <button type="button" className="btn" onClick={onClose}>
          Done
        </button>
      </div>
      {sorted.length === 0 && <p className="muted">No open windows.</p>}
      <ul className={styles.cards}>
        {sorted.map((w) => {
          const Icon = APPS[w.app].icon;
          return (
            <li key={w.id} className={styles.card}>
              <button
                type="button"
                className={styles.cardMain}
                onClick={() => {
                  wm.focus(w.id);
                  onClose();
                }}
              >
                <Icon size={20} aria-hidden />
                <span>{w.title}</span>
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Close ${w.title}`}
                onClick={() => wm.requestClose(w.id)}
              >
                <X size={18} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
