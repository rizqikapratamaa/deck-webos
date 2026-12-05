/**
 * iOS double-tap zoom guard (ADR-0014). iOS Safari ignores `user-scalable=no` and often
 * `touch-action`, so a `touchend` arriving within 350 ms AND 40 px of the previous one is
 * cancelled. Taps inside inputs/textareas/selects/contenteditable are never cancelled.
 * Pinch gestures (gesturestart/change/end) are cancelled too.
 */

export const DOUBLE_TAP_MS = 350;
export const DOUBLE_TAP_PX = 40;

interface TapEventLike {
  target: EventTarget | null;
  changedTouches?: ArrayLike<{ clientX: number; clientY: number }>;
  cancelable?: boolean;
  preventDefault(): void;
}

function isEditable(t: EventTarget | null): boolean {
  const el = t as {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (s: string) => unknown;
  } | null;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return !!el.closest?.('input, textarea, select, [contenteditable="true"]');
}

export function createZoomGuard(now: () => number = () => performance.now()) {
  let last: { t: number; x: number; y: number } | null = null;
  return {
    /** Returns true if the event was cancelled. */
    onTouchEnd(e: TapEventLike): boolean {
      const touch = e.changedTouches?.[0];
      if (!touch) return false;
      const t = now();
      const prev = last;
      last = { t, x: touch.clientX, y: touch.clientY };
      if (isEditable(e.target)) return false;
      if (
        prev &&
        t - prev.t < DOUBLE_TAP_MS &&
        Math.hypot(touch.clientX - prev.x, touch.clientY - prev.y) < DOUBLE_TAP_PX
      ) {
        e.preventDefault();
        last = null;
        return true;
      }
      return false;
    },
    onGesture(e: { preventDefault(): void }): void {
      e.preventDefault();
    },
  };
}

/** Installs the guard on a document/element. Returns an uninstaller. */
export function installZoomGuard(target: EventTarget = document): () => void {
  const g = createZoomGuard();
  const end = (e: Event) => g.onTouchEnd(e as unknown as TapEventLike);
  const gesture = (e: Event) => g.onGesture(e);
  const opts = { passive: false, capture: true } as AddEventListenerOptions;
  target.addEventListener('touchend', end, opts);
  for (const n of ['gesturestart', 'gesturechange', 'gestureend'])
    target.addEventListener(n, gesture, opts);
  return () => {
    target.removeEventListener('touchend', end, opts);
    for (const n of ['gesturestart', 'gesturechange', 'gestureend'])
      target.removeEventListener(n, gesture, opts);
  };
}
