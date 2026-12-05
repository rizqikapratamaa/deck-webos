/** Zoom and pan math for the image viewer. Offsets are px from the centre of the stage. */

export interface Size {
  w: number;
  h: number;
}
export interface View {
  scale: number;
  x: number;
  y: number;
}

export const MIN_SCALE = 0.02;
export const MAX_SCALE = 32;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Image size on screen at scale 1, after a rotation by `rot` degrees (multiple of 90). */
export function rotated(img: Size, rot: number): Size {
  return rot % 180 === 0 ? img : { w: img.h, h: img.w };
}

/** Scale that fits the whole image in the stage; never upscales past 100 %. */
export function fitScale(img: Size, stage: Size, rot: number): number {
  const r = rotated(img, rot);
  if (r.w <= 0 || r.h <= 0 || stage.w <= 0 || stage.h <= 0) return 1;
  return Math.min(1, stage.w / r.w, stage.h / r.h);
}

/** Keeps the image over the stage: centred on an axis where it is smaller, edges bounded otherwise. */
export function clampPan(v: View, img: Size, stage: Size, rot: number): View {
  const r = rotated(img, rot);
  const mx = Math.max(0, (r.w * v.scale - stage.w) / 2);
  const my = Math.max(0, (r.h * v.scale - stage.h) / 2);
  return { scale: v.scale, x: clamp(v.x, -mx, mx), y: clamp(v.y, -my, my) };
}

/** Zooms to `scale` keeping the image point under `p` (px from the stage centre) still. */
export function zoomAt(v: View, scale: number, p: { x: number; y: number }): View {
  const s = clamp(scale, MIN_SCALE, MAX_SCALE);
  const k = s / v.scale;
  return { scale: s, x: p.x - (p.x - v.x) * k, y: p.y - (p.y - v.y) * k };
}
