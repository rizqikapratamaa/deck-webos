import { LayoutGrid } from 'lucide-react';
import { APPS, DOCK_APPS, appAvailable, appOpenArgs } from '../apps/registry';
import { useAuth } from '../stores/auth';
import { useWm, wm } from '../wm/store';
import styles from './Dock.module.css';

/**
 * Dock (ADR-0012): pinned apps plus running-indicator dots. Clicking a running app
 * focuses (or restores) its most recent window; Shift-click always opens a new one.
 * On mobile it sits at the bottom with an app-switcher button. With `autoHide` (a maximized
 * window) it slides out of view and comes back when the pointer reaches the bottom edge or
 * focus moves into it.
 */
export function Dock({
  mobile,
  autoHide = false,
  onSwitcher,
}: {
  mobile: boolean;
  autoHide?: boolean;
  onSwitcher: () => void;
}) {
  const windows = useWm((s) => s.windows);
  const focusedId = useWm((s) => s.focusedId);
  const focusedApp = windows.find((w) => w.id === focusedId)?.app;
  const embeds = useAuth((s) => s.state?.embeds);
  // Apps not in the dock still show while they have windows open.
  const extra = [...new Set(windows.map((w) => w.app))]
    .filter((a) => !APPS[a].inDock)
    .map((a) => APPS[a]);

  return (
    <>
      {autoHide && <div className={styles.reveal} aria-hidden />}
      <nav
        className={`${styles.dock} ${mobile ? styles.mobile : ''} ${autoHide ? styles.hide : ''}`}
        aria-label="Dock"
      >
        <ul className={styles.list}>
          {[...DOCK_APPS.filter((a) => appAvailable(a.id, embeds)), ...extra].map((app) => {
            const mine = windows.filter((w) => w.app === app.id);
            const running = mine.length > 0;
            return (
              <li key={app.id}>
                <button
                  type="button"
                  className={`${styles.btn} ${focusedApp === app.id ? styles.active : ''}`}
                  aria-label={`${app.title}${running ? ` (${mine.length} open)` : ''}`}
                  title={app.title}
                  onClick={(e) => {
                    const top = [...mine].sort((a, b) => b.z - a.z)[0];
                    if (top && !e.shiftKey) {
                      if (top.id === focusedId && !top.minimized && !mobile) wm.minimize(top.id);
                      else wm.focus(top.id);
                    } else {
                      wm.open(appOpenArgs(app.id));
                    }
                  }}
                >
                  <app.icon size={mobile ? 22 : 24} aria-hidden strokeWidth={1.75} />
                  {running && <span className={styles.dot} aria-hidden />}
                </button>
              </li>
            );
          })}
          {mobile && (
            <li>
              <button
                type="button"
                className={styles.btn}
                aria-label="Switch windows"
                onClick={onSwitcher}
              >
                <LayoutGrid size={22} aria-hidden strokeWidth={1.75} />
                {windows.length > 0 && <span className={styles.count}>{windows.length}</span>}
              </button>
            </li>
          )}
        </ul>
      </nav>
    </>
  );
}
