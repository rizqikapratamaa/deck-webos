import { Suspense, useEffect, useId, useRef, useState } from 'react';
import { Maximize2, Minimize2, Minus, X } from 'lucide-react';
import { APPS } from '../apps/registry';
import { useWm, wm } from '../wm/store';
import { zoneAt, snapRect, type SnapZone } from '../wm/reducer';
import { ErrorBoundary } from './ErrorBoundary';
import styles from './Window.module.css';

type Dir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const DIRS: Dir[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const STEP = 16;

/**
 * A desktop window (ADR-0012): drag by the title bar, resize from edges and corners,
 * snap to halves/quarters by dragging to an edge, keyboard move/resize from the
 * focused title bar (arrows; Shift+arrows resize; Enter maximizes).
 */
export function Window({
  id,
  mobile,
  desktopRef,
}: {
  id: string;
  mobile: boolean;
  desktopRef: React.RefObject<HTMLDivElement | null>;
}) {
  const win = useWm((s) => s.windows.find((w) => w.id === id));
  const focused = useWm((s) => s.focusedId === id);
  const vp = useWm((s) => s.viewport);
  const titleId = useId();
  const [signal, setSignal] = useState<AbortSignal | null>(null);
  const [preview, setPreview] = useState<SnapZone | 'maximize' | null>(null);
  const frame = useRef<HTMLElement>(null);

  // Created in an effect (not useMemo) so StrictMode's mount/unmount/mount gets a live signal.
  useEffect(() => {
    const c = new AbortController();
    setSignal(c.signal);
    return () => c.abort();
  }, []);

  // Focus moves into the window when it becomes the focused one.
  useEffect(() => {
    if (focused && frame.current && !frame.current.contains(document.activeElement)) {
      const target = frame.current.querySelector<HTMLElement>('[data-autofocus]') ?? frame.current;
      target.focus({ preventScroll: true });
    }
  }, [focused]);

  if (!win) return null;
  const def = APPS[win.app];
  const App = def.component;

  const desktopPoint = (e: PointerEvent | React.PointerEvent) => {
    const r = desktopRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };

  const startDrag = (e: React.PointerEvent) => {
    if (mobile || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const start = desktopPoint(e);
    // When dragging a maximized window, keep the grab point proportionally under the pointer.
    const geom = win.maximized || win.snapped ? (win.restore ?? win) : win;
    const ratio = win.maximized || win.snapped ? (start.x - win.x) / win.w : null;
    const origin = ratio === null ? { x: win.x, y: win.y } : { x: start.x - ratio * geom.w, y: 0 };
    let moved = false;
    let zone: SnapZone | 'maximize' | null = null;
    const move = (ev: PointerEvent) => {
      const p = desktopPoint(ev);
      if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < 4) return;
      moved = true;
      wm.focus(id);
      useWm
        .getState()
        .dispatch({ type: 'move', id, x: origin.x + p.x - start.x, y: origin.y + p.y - start.y });
      zone = zoneAt(p.x, p.y, vp);
      setPreview(zone);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setPreview(null);
      if (zone === 'maximize') wm.toggleMaximize(id);
      else if (zone) useWm.getState().dispatch({ type: 'snap', id, zone });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const startResize = (dir: Dir) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const start = desktopPoint(e);
    const o = { x: win.x, y: win.y, w: win.w, h: win.h };
    const move = (ev: PointerEvent) => {
      const p = desktopPoint(ev);
      const dx = p.x - start.x;
      const dy = p.y - start.y;
      let { x, y, w, h } = o;
      if (dir.includes('e')) w = Math.max(win.minW, o.w + dx);
      if (dir.includes('s')) h = Math.max(win.minH, o.h + dy);
      if (dir.includes('w')) {
        w = Math.max(win.minW, o.w - dx);
        x = o.x + o.w - w;
      }
      if (dir.includes('n')) {
        h = Math.max(win.minH, o.h - dy);
        y = o.y + o.h - h;
      }
      useWm.getState().dispatch({ type: 'resize', id, rect: { x, y, w, h } });
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const onTitleKey = (e: React.KeyboardEvent) => {
    if (mobile || e.target !== e.currentTarget) return;
    const d = {
      ArrowLeft: [-STEP, 0],
      ArrowRight: [STEP, 0],
      ArrowUp: [0, -STEP],
      ArrowDown: [0, STEP],
    }[e.key];
    if (d) {
      e.preventDefault();
      if (e.shiftKey) {
        useWm
          .getState()
          .dispatch({
            type: 'resize',
            id,
            rect: { x: win.x, y: win.y, w: win.w + d[0]!, h: win.h + d[1]! },
          });
      } else {
        useWm.getState().dispatch({ type: 'move', id, x: win.x + d[0]!, y: win.y + d[1]! });
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      wm.toggleMaximize(id);
    }
  };

  const full = mobile || win.maximized;
  const style: React.CSSProperties = full
    ? { zIndex: `calc(var(--z-window) + ${win.z})` as unknown as number }
    : {
        left: win.x,
        top: win.y,
        width: win.w,
        height: win.h,
        zIndex: `calc(var(--z-window) + ${win.z})` as unknown as number,
      };
  const hidden = win.minimized || (mobile && !focused);
  const pr =
    preview && preview !== 'maximize'
      ? snapRect(preview, vp)
      : preview === 'maximize'
        ? { x: 0, y: 0, ...vp }
        : null;

  return (
    <>
      {pr && (
        <div
          className={styles.preview}
          style={{ left: pr.x, top: pr.y, width: pr.w, height: pr.h }}
          aria-hidden
        />
      )}
      <section
        ref={frame}
        className={`${styles.window} ${full ? styles.full : ''} ${focused ? styles.focused : ''}`}
        style={style}
        hidden={hidden}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-app={win.app}
        data-window-id={id}
        onPointerDownCapture={() => !focused && wm.focus(id)}
        onFocusCapture={() => !focused && wm.focus(id)}
      >
        <header
          className={styles.titlebar}
          onPointerDown={startDrag}
          onDoubleClick={(e) =>
            !mobile && !(e.target as HTMLElement).closest('button') && wm.toggleMaximize(id)
          }
          onKeyDown={onTitleKey}
          tabIndex={0}
          aria-label={`${win.title} window. Arrow keys move, Shift and arrows resize, Enter maximizes.`}
        >
          <def.icon size={15} aria-hidden className={styles.appIcon} />
          <h2 id={titleId} className={styles.title}>
            {win.title}
          </h2>
          <div className={styles.controls}>
            <button
              type="button"
              className="icon-btn"
              aria-label="Minimize"
              onClick={() => wm.minimize(id)}
            >
              <Minus size={15} aria-hidden />
            </button>
            {!mobile && (
              <button
                type="button"
                className="icon-btn"
                aria-label={win.maximized ? 'Restore' : 'Maximize'}
                onClick={() => wm.toggleMaximize(id)}
              >
                {win.maximized ? (
                  <Minimize2 size={14} aria-hidden />
                ) : (
                  <Maximize2 size={14} aria-hidden />
                )}
              </button>
            )}
            <button
              type="button"
              className={`icon-btn ${styles.close}`}
              aria-label="Close"
              onClick={() => wm.close(id)}
            >
              <X size={15} aria-hidden />
            </button>
          </div>
        </header>
        <div className={styles.content}>
          <ErrorBoundary label={def.title}>
            <Suspense fallback={<div className={styles.loading}>Loading {def.title}…</div>}>
              {signal && <App win={win} active={focused} mobile={mobile} signal={signal} />}
            </Suspense>
          </ErrorBoundary>
        </div>
        {!full &&
          DIRS.map((d) => (
            <div
              key={d}
              className={`${styles.handle} ${styles[`h_${d}`]}`}
              onPointerDown={startResize(d)}
              aria-hidden
            />
          ))}
      </section>
    </>
  );
}
