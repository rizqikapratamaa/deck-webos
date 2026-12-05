import { describe, expect, it } from 'vitest';
import { createZoomGuard, installZoomGuard } from './zoomGuard';

function tap(x: number, y: number, target: unknown = { tagName: 'DIV' }) {
  let prevented = false;
  return {
    ev: {
      target,
      changedTouches: [{ clientX: x, clientY: y }],
      preventDefault: () => (prevented = true),
    } as never,
    prevented: () => prevented,
  };
}

describe('zoom guard', () => {
  it('cancels a second tap within 350 ms and 40 px', () => {
    let t = 0;
    const g = createZoomGuard(() => t);
    const a = tap(100, 100);
    g.onTouchEnd(a.ev);
    t = 200;
    const b = tap(110, 120);
    expect(g.onTouchEnd(b.ev)).toBe(true);
    expect(b.prevented()).toBe(true);
    expect(a.prevented()).toBe(false);
  });

  it('allows slow taps and distant taps', () => {
    let t = 0;
    const g = createZoomGuard(() => t);
    g.onTouchEnd(tap(100, 100).ev);
    t = 400;
    expect(g.onTouchEnd(tap(100, 100).ev)).toBe(false);
    t = 500;
    expect(g.onTouchEnd(tap(300, 300).ev)).toBe(false);
  });

  it('does not treat a triple tap as two double taps', () => {
    let t = 0;
    const g = createZoomGuard(() => t);
    g.onTouchEnd(tap(1, 1).ev);
    t = 100;
    expect(g.onTouchEnd(tap(1, 1).ev)).toBe(true);
    t = 200;
    expect(g.onTouchEnd(tap(1, 1).ev)).toBe(false);
  });

  it.each(['INPUT', 'TEXTAREA', 'SELECT'])('never cancels taps inside %s', (tagName) => {
    let t = 0;
    const g = createZoomGuard(() => t);
    g.onTouchEnd(tap(5, 5, { tagName }).ev);
    t = 50;
    const b = tap(5, 5, { tagName });
    expect(g.onTouchEnd(b.ev)).toBe(false);
    expect(b.prevented()).toBe(false);
  });

  it('never cancels inside contenteditable or nested in an input wrapper', () => {
    let t = 0;
    const g = createZoomGuard(() => t);
    g.onTouchEnd(tap(5, 5).ev);
    t = 50;
    expect(g.onTouchEnd(tap(5, 5, { tagName: 'SPAN', isContentEditable: true }).ev)).toBe(false);
    t = 60;
    expect(g.onTouchEnd(tap(5, 5, { tagName: 'SPAN', closest: () => ({}) }).ev)).toBe(false);
  });

  it('cancels gesture events once installed', () => {
    const target = new EventTarget();
    const off = installZoomGuard(target);
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
      const e = new Event(type, { cancelable: true });
      target.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    }
    off();
    const after = new Event('gesturestart', { cancelable: true });
    target.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });
});
