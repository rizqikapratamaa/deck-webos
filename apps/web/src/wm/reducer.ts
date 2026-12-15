/**
 * Window manager as a pure reducer (ADR-0012). The Zustand store in ./store.ts wraps it;
 * everything here is deterministic and unit-tested.
 */

export type AppId =
  | 'files'
  | 'viewer'
  | 'media'
  | 'editor'
  | 'terminal'
  | 'monitor'
  | 'audit'
  | 'settings'
  | 'games'
  | 'docker'
  | 'cleanup'
  | 'screen'
  | 'hermes'
  | 'vscode';

export type SnapZone = 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Win extends Rect {
  id: string;
  app: AppId;
  title: string;
  props: Record<string, unknown>;
  /** Singleton key: opening the same app with the same key focuses this window. */
  key: string | null;
  z: number;
  minimized: boolean;
  maximized: boolean;
  snapped: SnapZone | null;
  /** Geometry to restore after maximize/snap. */
  restore: Rect | null;
  minW: number;
  minH: number;
}

export interface WmState {
  windows: Win[];
  focusedId: string | null;
  nextZ: number;
  nextId: number;
  /** Desktop area (below the menu bar, above the dock). */
  viewport: { w: number; h: number };
}

export interface OpenArgs {
  app: AppId;
  title: string;
  props?: Record<string, unknown>;
  key?: string | null;
  size?: { w: number; h: number };
  min?: { w: number; h: number };
}

export type WmAction =
  | ({ type: 'open' } & OpenArgs)
  | { type: 'close'; id: string }
  | { type: 'focus'; id: string }
  | { type: 'minimize'; id: string }
  | { type: 'toggleMaximize'; id: string }
  | { type: 'restore'; id: string }
  | { type: 'move'; id: string; x: number; y: number }
  | { type: 'resize'; id: string; rect: Rect }
  | { type: 'snap'; id: string; zone: SnapZone }
  | { type: 'viewport'; w: number; h: number }
  | { type: 'setTitle'; id: string; title: string }
  | { type: 'setProps'; id: string; props: Record<string, unknown> }
  | { type: 'cycle'; dir: 1 | -1 };

export const DEFAULT_MIN = { w: 320, h: 200 };
/** Part of a window that must stay on screen so it can always be grabbed again. */
export const GRAB_MARGIN = 64;
export const TITLEBAR = 34;

export function initialState(viewport = { w: 1280, h: 720 }): WmState {
  return { windows: [], focusedId: null, nextZ: 1, nextId: 1, viewport };
}

/** Keeps a window grabbable: title bar inside vertically, ≥ GRAB_MARGIN px inside horizontally. */
export function clampRect(r: Rect, vp: { w: number; h: number }, min = DEFAULT_MIN): Rect {
  const w = Math.max(min.w, Math.min(r.w, Math.max(min.w, vp.w)));
  const h = Math.max(min.h, Math.min(r.h, Math.max(min.h, vp.h)));
  const x = Math.min(Math.max(r.x, GRAB_MARGIN - w), vp.w - GRAB_MARGIN);
  const y = Math.min(Math.max(r.y, 0), Math.max(0, vp.h - TITLEBAR));
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

export function snapRect(zone: SnapZone, vp: { w: number; h: number }): Rect {
  const hw = Math.floor(vp.w / 2);
  const hh = Math.floor(vp.h / 2);
  switch (zone) {
    case 'left':
      return { x: 0, y: 0, w: hw, h: vp.h };
    case 'right':
      return { x: hw, y: 0, w: vp.w - hw, h: vp.h };
    case 'top-left':
      return { x: 0, y: 0, w: hw, h: hh };
    case 'top-right':
      return { x: hw, y: 0, w: vp.w - hw, h: hh };
    case 'bottom-left':
      return { x: 0, y: hh, w: hw, h: vp.h - hh };
    case 'bottom-right':
      return { x: hw, y: hh, w: vp.w - hw, h: vp.h - hh };
  }
}

/** Which snap zone a pointer at (x, y) in desktop coordinates selects, if any. */
export function zoneAt(
  x: number,
  y: number,
  vp: { w: number; h: number },
  edge = 12,
): SnapZone | 'maximize' | null {
  const left = x <= edge;
  const right = x >= vp.w - edge;
  const top = y <= edge;
  const bottom = y >= vp.h - edge;
  if (left && top) return 'top-left';
  if (right && top) return 'top-right';
  if (left && bottom) return 'bottom-left';
  if (right && bottom) return 'bottom-right';
  if (left) return 'left';
  if (right) return 'right';
  if (top) return 'maximize';
  return null;
}

function topVisible(windows: Win[], exclude?: string): string | null {
  let best: Win | null = null;
  for (const w of windows) {
    if (w.id === exclude || w.minimized) continue;
    if (!best || w.z > best.z) best = w;
  }
  return best?.id ?? null;
}

function update(s: WmState, id: string, f: (w: Win) => Win): WmState {
  return { ...s, windows: s.windows.map((w) => (w.id === id ? f(w) : w)) };
}

function raise(s: WmState, id: string): WmState {
  if (!s.windows.some((w) => w.id === id)) return s;
  const top = s.windows.find((w) => w.id === id)!;
  const isTop =
    s.focusedId === id && !top.minimized && s.windows.every((w) => w.id === id || w.z < top.z);
  if (isTop) return s;
  return {
    ...update(s, id, (w) => ({ ...w, z: s.nextZ, minimized: false })),
    focusedId: id,
    nextZ: s.nextZ + 1,
  };
}

export function reducer(s: WmState, a: WmAction): WmState {
  switch (a.type) {
    case 'open': {
      if (a.key) {
        const existing = s.windows.find((w) => w.app === a.app && w.key === a.key);
        if (existing) {
          const merged = a.props
            ? update(s, existing.id, (w) => ({ ...w, props: { ...w.props, ...a.props } }))
            : s;
          return raise(merged, existing.id);
        }
      }
      const min = a.min ?? DEFAULT_MIN;
      // New windows open fully on screen: shrink to the viewport, cascade, keep inside.
      const vp = s.viewport;
      const size = { w: Math.min(a.size?.w ?? 760, vp.w), h: Math.min(a.size?.h ?? 520, vp.h) };
      const n = s.windows.length % 8;
      const inside = (v: number, max: number) => Math.max(0, Math.min(v, max));
      const rect = clampRect(
        {
          x: inside(Math.round((vp.w - size.w) / 2) + (n - 3) * 28, vp.w - size.w),
          y: inside(Math.round((vp.h - size.h) / 2.4) + (n - 3) * 28, vp.h - size.h),
          ...size,
        },
        s.viewport,
        min,
      );
      const id = `w${s.nextId}`;
      const win: Win = {
        id,
        app: a.app,
        title: a.title,
        props: a.props ?? {},
        key: a.key ?? null,
        ...rect,
        z: s.nextZ,
        minimized: false,
        maximized: false,
        snapped: null,
        restore: null,
        minW: min.w,
        minH: min.h,
      };
      return {
        ...s,
        windows: [...s.windows, win],
        focusedId: id,
        nextZ: s.nextZ + 1,
        nextId: s.nextId + 1,
      };
    }
    case 'close': {
      const windows = s.windows.filter((w) => w.id !== a.id);
      if (windows.length === s.windows.length) return s;
      const focusedId = s.focusedId === a.id ? topVisible(windows) : s.focusedId;
      return { ...s, windows, focusedId };
    }
    case 'focus':
      return raise(s, a.id);
    case 'minimize': {
      const next = update(s, a.id, (w) => ({ ...w, minimized: true }));
      return {
        ...next,
        focusedId: s.focusedId === a.id ? topVisible(next.windows, a.id) : s.focusedId,
      };
    }
    case 'toggleMaximize': {
      const w = s.windows.find((x) => x.id === a.id);
      if (!w) return s;
      if (w.maximized || w.snapped) return reducer(s, { type: 'restore', id: a.id });
      return raise(
        update(s, a.id, (x) => ({
          ...x,
          maximized: true,
          snapped: null,
          restore: { x: x.x, y: x.y, w: x.w, h: x.h },
        })),
        a.id,
      );
    }
    case 'restore': {
      return raise(
        update(s, a.id, (w) => {
          const r = w.restore ?? w;
          return {
            ...w,
            ...clampRect(r, s.viewport, { w: w.minW, h: w.minH }),
            maximized: false,
            snapped: null,
            restore: null,
            minimized: false,
          };
        }),
        a.id,
      );
    }
    case 'move':
      return update(s, a.id, (w) => {
        // Dragging a maximized or snapped window restores its size first.
        const base = w.maximized || w.snapped ? { ...w, ...(w.restore ?? {}) } : w;
        const r = clampRect({ x: a.x, y: a.y, w: base.w, h: base.h }, s.viewport, {
          w: w.minW,
          h: w.minH,
        });
        return { ...w, ...r, maximized: false, snapped: null, restore: null };
      });
    case 'resize':
      return update(s, a.id, (w) => ({
        ...w,
        ...clampRect(a.rect, s.viewport, { w: w.minW, h: w.minH }),
        maximized: false,
        snapped: null,
        restore: null,
      }));
    case 'snap':
      return raise(
        update(s, a.id, (w) => ({
          ...w,
          ...snapRect(a.zone, s.viewport),
          snapped: a.zone,
          maximized: false,
          restore: w.restore ?? { x: w.x, y: w.y, w: w.w, h: w.h },
        })),
        a.id,
      );
    case 'viewport': {
      const vp = { w: Math.max(1, a.w), h: Math.max(1, a.h) };
      return {
        ...s,
        viewport: vp,
        windows: s.windows.map((w) =>
          w.snapped
            ? { ...w, ...snapRect(w.snapped, vp) }
            : {
                ...w,
                ...clampRect(w, vp, { w: Math.min(w.minW, vp.w), h: Math.min(w.minH, vp.h) }),
              },
        ),
      };
    }
    case 'setTitle':
      return update(s, a.id, (w) => (w.title === a.title ? w : { ...w, title: a.title }));
    case 'setProps':
      return update(s, a.id, (w) => ({ ...w, props: { ...w.props, ...a.props } }));
    case 'cycle': {
      const order = [...s.windows].sort((x, y) => x.z - y.z);
      if (order.length === 0) return s;
      const i = order.findIndex((w) => w.id === s.focusedId);
      const next = order[(i + a.dir + order.length) % order.length]!;
      return raise(s, next.id);
    }
  }
}

/** Serializable part for localStorage persistence. */
export interface Persisted {
  v: 1;
  windows: Win[];
  focusedId: string | null;
}

export function toPersisted(s: WmState): Persisted {
  return { v: 1, windows: s.windows, focusedId: s.focusedId };
}

/** Restores a persisted layout, clamped to the current viewport; ignores garbage. */
export function fromPersisted(
  raw: unknown,
  viewport: { w: number; h: number },
  known: readonly AppId[],
): WmState {
  const base = initialState(viewport);
  const p = raw as Partial<Persisted> | null;
  if (!p || p.v !== 1 || !Array.isArray(p.windows)) return base;
  const windows: Win[] = [];
  let maxZ = 0;
  let maxId = 0;
  for (const w of p.windows.slice(0, 40)) {
    if (!w || typeof w.id !== 'string' || !known.includes(w.app)) continue;
    const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    const minW = num(w.minW, DEFAULT_MIN.w);
    const minH = num(w.minH, DEFAULT_MIN.h);
    const rect = clampRect(
      { x: num(w.x, 40), y: num(w.y, 40), w: num(w.w, 760), h: num(w.h, 520) },
      viewport,
      { w: minW, h: minH },
    );
    windows.push({
      id: w.id,
      app: w.app,
      title: typeof w.title === 'string' ? w.title : w.app,
      props: w.props && typeof w.props === 'object' ? w.props : {},
      key: typeof w.key === 'string' ? w.key : null,
      ...(w.snapped ? snapRect(w.snapped, viewport) : rect),
      z: num(w.z, 1),
      minimized: !!w.minimized,
      maximized: !!w.maximized,
      snapped: w.snapped ?? null,
      restore: w.restore ?? null,
      minW,
      minH,
    });
    maxZ = Math.max(maxZ, num(w.z, 1));
    maxId = Math.max(maxId, Number(String(w.id).replace(/\D/g, '')) || 0);
  }
  const focusedId = windows.some((w) => w.id === p.focusedId)
    ? (p.focusedId ?? null)
    : topVisible(windows);
  return { windows, focusedId, nextZ: maxZ + 1, nextId: maxId + 1, viewport };
}
