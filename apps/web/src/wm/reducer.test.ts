import { describe, expect, it } from 'vitest';
import {
  clampRect,
  fromPersisted,
  GRAB_MARGIN,
  initialState,
  reducer,
  snapRect,
  toPersisted,
  zoneAt,
  type WmState,
} from './reducer';

const vp = { w: 1200, h: 800 };
const open = (s: WmState, app: 'files' | 'monitor' = 'files', key: string | null = null) =>
  reducer(s, { type: 'open', app, title: app, key });

describe('window manager reducer', () => {
  it('opens windows focused and on top, cascading', () => {
    let s = open(initialState(vp));
    s = open(s);
    expect(s.windows).toHaveLength(2);
    expect(s.focusedId).toBe('w2');
    expect(s.windows[1]!.z).toBeGreaterThan(s.windows[0]!.z);
    expect(s.windows[1]!.x).not.toBe(s.windows[0]!.x);
  });

  it('opens new windows fully inside a small viewport', () => {
    let s = initialState({ w: 800, h: 560 });
    for (let i = 0; i < 8; i++)
      s = reducer(s, { type: 'open', app: 'files', title: 'f', size: { w: 900, h: 580 } });
    for (const w of s.windows) {
      expect(w.x).toBeGreaterThanOrEqual(0);
      expect(w.y).toBeGreaterThanOrEqual(0);
      expect(w.x + w.w).toBeLessThanOrEqual(800);
      expect(w.y + w.h).toBeLessThanOrEqual(560);
    }
  });

  it('focuses an existing singleton instead of opening another', () => {
    let s = open(initialState(vp), 'monitor', 'monitor');
    s = open(s);
    s = reducer(s, { type: 'open', app: 'monitor', title: 'm', key: 'monitor', props: { a: 1 } });
    expect(s.windows).toHaveLength(2);
    expect(s.focusedId).toBe('w1');
    expect(s.windows[0]!.props).toEqual({ a: 1 });
  });

  it('closing the focused window focuses the next topmost visible one', () => {
    let s = open(open(open(initialState(vp))));
    s = reducer(s, { type: 'minimize', id: 'w2' });
    expect(s.focusedId).toBe('w3');
    s = reducer(s, { type: 'close', id: 'w3' });
    expect(s.focusedId).toBe('w1');
    s = reducer(s, { type: 'close', id: 'w1' });
    expect(s.focusedId).toBeNull();
  });

  it('focus raises and un-minimizes', () => {
    let s = open(open(initialState(vp)));
    s = reducer(s, { type: 'minimize', id: 'w1' });
    s = reducer(s, { type: 'focus', id: 'w1' });
    const w1 = s.windows.find((w) => w.id === 'w1')!;
    expect(w1.minimized).toBe(false);
    expect(s.focusedId).toBe('w1');
    expect(w1.z).toBe(Math.max(...s.windows.map((w) => w.z)));
  });

  it('maximize and restore round-trip the geometry', () => {
    let s = open(initialState(vp));
    const before = { ...s.windows[0]! };
    s = reducer(s, { type: 'toggleMaximize', id: 'w1' });
    expect(s.windows[0]!.maximized).toBe(true);
    s = reducer(s, { type: 'toggleMaximize', id: 'w1' });
    expect(s.windows[0]).toMatchObject({
      maximized: false,
      x: before.x,
      y: before.y,
      w: before.w,
      h: before.h,
    });
  });

  it('snaps to halves and quarters and restores', () => {
    let s = open(initialState(vp));
    s = reducer(s, { type: 'snap', id: 'w1', zone: 'left' });
    expect(s.windows[0]).toMatchObject({ x: 0, y: 0, w: 600, h: 800, snapped: 'left' });
    s = reducer(s, { type: 'snap', id: 'w1', zone: 'bottom-right' });
    expect(s.windows[0]).toMatchObject({ x: 600, y: 400, w: 600, h: 400 });
    s = reducer(s, { type: 'restore', id: 'w1' });
    expect(s.windows[0]!.snapped).toBeNull();
    expect(s.windows[0]!.w).toBe(760);
  });

  it('keeps windows grabbable when moved off screen', () => {
    let s = open(initialState(vp));
    s = reducer(s, { type: 'move', id: 'w1', x: 5000, y: 5000 });
    const w = s.windows[0]!;
    expect(w.x).toBe(vp.w - GRAB_MARGIN);
    expect(w.y).toBeLessThanOrEqual(vp.h - 34);
    s = reducer(s, { type: 'move', id: 'w1', x: -5000, y: -50 });
    expect(s.windows[0]!.x + s.windows[0]!.w).toBe(GRAB_MARGIN);
    expect(s.windows[0]!.y).toBe(0);
  });

  it('enforces minimum sizes on resize', () => {
    let s = reducer(initialState(vp), {
      type: 'open',
      app: 'files',
      title: 'f',
      min: { w: 400, h: 300 },
    });
    s = reducer(s, { type: 'resize', id: 'w1', rect: { x: 10, y: 10, w: 50, h: 50 } });
    expect(s.windows[0]).toMatchObject({ w: 400, h: 300 });
  });

  it('re-clamps on viewport changes and re-snaps snapped windows', () => {
    let s = open(open(initialState(vp)));
    s = reducer(s, { type: 'snap', id: 'w2', zone: 'right' });
    s = reducer(s, { type: 'viewport', w: 600, h: 400 });
    expect(s.windows[1]).toMatchObject({ x: 300, w: 300, h: 400 });
    for (const w of s.windows) expect(w.x).toBeLessThanOrEqual(600 - GRAB_MARGIN);
  });

  it('cycles focus through windows', () => {
    let s = open(open(open(initialState(vp))));
    s = reducer(s, { type: 'cycle', dir: 1 });
    expect(s.focusedId).toBe('w1');
  });

  it('persists and restores layouts, dropping garbage and unknown apps', () => {
    let s = open(open(initialState(vp)));
    s = reducer(s, { type: 'snap', id: 'w1', zone: 'left' });
    const raw = JSON.parse(JSON.stringify(toPersisted(s)));
    raw.windows.push({ id: 'w9', app: 'evil' }, null);
    const restored = fromPersisted(raw, { w: 1000, h: 700 }, ['files']);
    expect(restored.windows.map((w) => w.id)).toEqual(['w1', 'w2']);
    expect(restored.windows[0]).toMatchObject({ w: 500, h: 700 });
    expect(restored.nextId).toBe(3);
    expect(fromPersisted('nonsense', vp, ['files']).windows).toEqual([]);
  });
});

describe('geometry helpers', () => {
  it('zoneAt detects edges and corners', () => {
    expect(zoneAt(0, 300, vp)).toBe('left');
    expect(zoneAt(1199, 300, vp)).toBe('right');
    expect(zoneAt(500, 0, vp)).toBe('maximize');
    expect(zoneAt(0, 0, vp)).toBe('top-left');
    expect(zoneAt(1199, 799, vp)).toBe('bottom-right');
    expect(zoneAt(500, 300, vp)).toBeNull();
  });
  it('snapRect covers the viewport without gaps on odd sizes', () => {
    const odd = { w: 1001, h: 701 };
    const l = snapRect('left', odd);
    const r = snapRect('right', odd);
    expect(l.w + r.w).toBe(1001);
    expect(clampRect({ x: 0, y: 0, w: 10, h: 10 }, odd)).toMatchObject({ w: 320, h: 200 });
  });
});
