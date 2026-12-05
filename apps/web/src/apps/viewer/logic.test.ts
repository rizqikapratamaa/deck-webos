import { describe, expect, it } from 'vitest';
import { MAX_SCALE, clampPan, fitScale, zoomAt } from './logic';

describe('fitScale', () => {
  it('shrinks large images to fit and never upscales', () => {
    expect(fitScale({ w: 2000, h: 1000 }, { w: 1000, h: 1000 }, 0)).toBe(0.5);
    expect(fitScale({ w: 100, h: 50 }, { w: 1000, h: 1000 }, 0)).toBe(1);
  });

  it('swaps sides when rotated by 90 degrees', () => {
    expect(fitScale({ w: 2000, h: 1000 }, { w: 1000, h: 500 }, 90)).toBe(0.25);
    expect(fitScale({ w: 2000, h: 1000 }, { w: 1000, h: 500 }, 180)).toBe(0.5);
  });

  it('falls back to 1 before sizes are known', () => {
    expect(fitScale({ w: 0, h: 0 }, { w: 800, h: 600 }, 0)).toBe(1);
  });
});

describe('zoomAt', () => {
  it('keeps the point under the cursor still', () => {
    const v = { scale: 1, x: 10, y: -20 };
    const p = { x: 100, y: 50 };
    const n = zoomAt(v, 2, p);
    // Image point under p before and after must match: (p - offset) / scale.
    expect((p.x - n.x) / n.scale).toBeCloseTo((p.x - v.x) / v.scale);
    expect((p.y - n.y) / n.scale).toBeCloseTo((p.y - v.y) / v.scale);
  });

  it('clamps the scale', () => {
    expect(zoomAt({ scale: 1, x: 0, y: 0 }, 1000, { x: 0, y: 0 }).scale).toBe(MAX_SCALE);
  });
});

describe('clampPan', () => {
  const img = { w: 1000, h: 500 };
  const stage = { w: 500, h: 500 };

  it('centres an axis where the image is smaller than the stage', () => {
    expect(clampPan({ scale: 1, x: 999, y: 999 }, img, stage, 0)).toEqual({
      scale: 1,
      x: 250,
      y: 0,
    });
  });

  it('bounds the edges when zoomed in', () => {
    expect(clampPan({ scale: 2, x: -5000, y: 80 }, img, stage, 0)).toEqual({
      scale: 2,
      x: -750,
      y: 80,
    });
  });

  it('uses rotated dimensions', () => {
    expect(clampPan({ scale: 1, x: 999, y: 999 }, img, stage, 90)).toEqual({
      scale: 1,
      x: 0,
      y: 250,
    });
  });
});
