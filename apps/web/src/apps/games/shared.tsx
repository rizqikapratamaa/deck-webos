import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pause } from 'lucide-react';
import styles from './Games.module.css';

/** True once the window's signal aborts; effects that depend on it then tear down. */
export function useAborted(signal: AbortSignal): boolean {
  const [aborted, setAborted] = useState(signal.aborted);
  useEffect(() => {
    const on = () => setAborted(true);
    signal.addEventListener('abort', on);
    return () => signal.removeEventListener('abort', on);
  }, [signal]);
  return aborted;
}

/** Latches to paused when the window loses focus or the page is hidden; Resume clears it. */
export function usePause(active: boolean) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (!active) setPaused(true);
  }, [active]);
  useEffect(() => {
    const on = () => {
      if (document.hidden) setPaused(true);
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return [paused, setPaused] as const;
}

/** requestAnimationFrame loop while `running`; `frame` gets seconds since the last frame. */
export function useLoop(running: boolean, frame: (dt: number) => void) {
  const ref = useRef(frame);
  useEffect(() => {
    ref.current = frame;
  });
  useEffect(() => {
    if (!running) return;
    let last = performance.now();
    let id = 0;
    const loop = (t: number) => {
      // Clamped so a stalled tab does not teleport the game forward.
      const dt = Math.min(0.05, Math.max(0, (t - last) / 1000));
      last = t;
      ref.current(dt);
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [running]);
}

/**
 * Window-level keys while `enabled`. `onKey` returns true for keys the game uses; only those
 * are preventDefault-ed, and modifier chords are left alone for Deck's own shortcuts.
 */
export function useKeys(enabled: boolean, onKey: (key: string, down: boolean) => boolean) {
  const ref = useRef(onKey);
  useEffect(() => {
    ref.current = onKey;
  });
  useEffect(() => {
    if (!enabled) return;
    const handle = (down: boolean) => (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (ref.current(e.key, down)) e.preventDefault();
    };
    const onDown = handle(true);
    const onUp = handle(false);
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [enabled]);
}

export type Draw = (
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  css: CSSStyleDeclaration,
) => void;

/** Canvas kept at its CSS box size times devicePixelRatio. Call `paint` to redraw. */
export function useCanvas(draw: Draw) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
  });
  const paint = useCallback(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // shortcut: a theme switch shows on the next paint (next frame, input or resize), not instantly.
    drawRef.current(ctx, w, h, getComputedStyle(c));
  }, []);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ro = new ResizeObserver(paint);
    ro.observe(c);
    return () => ro.disconnect();
  }, [paint]);
  return [ref, paint] as const;
}

export const tok = (css: CSSStyleDeclaration, name: string) => css.getPropertyValue(name).trim();

/** Uniform scale and centring offset to fit a lw × lh logical field into w × h pixels. */
export function fit(w: number, h: number, lw: number, lh: number) {
  const s = Math.max(0.0001, Math.min(w / lw, h / lh));
  return { s, ox: (w - lw * s) / 2, oy: (h - lh * s) / 2 };
}

/** Pointer position in logical field units. */
export function toField(
  e: { clientX: number; clientY: number },
  el: Element,
  lw: number,
  lh: number,
) {
  const r = el.getBoundingClientRect();
  const { s, ox, oy } = fit(r.width, r.height, lw, lh);
  return { x: (e.clientX - r.left - ox) / s, y: (e.clientY - r.top - oy) / s };
}

export function Overlay({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={styles.overlay}>
      <p className={styles.overlayTitle}>{title}</p>
      {children}
    </div>
  );
}

export function PauseButton({ onPause, disabled }: { onPause: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label="Pause"
      title="Pause (P)"
      onClick={onPause}
      disabled={disabled}
    >
      <Pause size={16} />
    </button>
  );
}
