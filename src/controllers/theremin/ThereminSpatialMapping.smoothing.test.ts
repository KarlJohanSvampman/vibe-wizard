import { describe, expect, it } from 'vitest';
import { smoothThereminPoint } from './ThereminSpatialMapping.js';

describe('smoothThereminPoint', () => {
  it('moves toward a tracked point without jumping directly to it', () => {
    const result = smoothThereminPoint({ x: 0.5, y: 0.5 }, { x: 1, y: 0 }, 1 / 90);
    expect(result.x).toBeGreaterThan(0.5);
    expect(result.x).toBeLessThan(1);
    expect(result.y).toBeLessThan(0.5);
    expect(result.y).toBeGreaterThan(0);
  });

  it('produces equivalent smoothing for equal elapsed time at different frame rates', () => {
    let at60 = { x: 0.5, y: 0.5 };
    let at120 = { x: 0.5, y: 0.5 };
    for (let i = 0; i < 6; i++) at60 = smoothThereminPoint(at60, { x: 1, y: 0 }, 1 / 60);
    for (let i = 0; i < 12; i++) at120 = smoothThereminPoint(at120, { x: 1, y: 0 }, 1 / 120);
    expect(at60.x).toBeCloseTo(at120.x, 10);
    expect(at60.y).toBeCloseTo(at120.y, 10);
  });

  it('ignores invalid or non-positive timing values', () => {
    const previous = { x: 0.4, y: 0.6 };
    expect(smoothThereminPoint(previous, { x: 1, y: 1 }, 0)).toBe(previous);
    expect(smoothThereminPoint(previous, { x: 1, y: 1 }, Number.NaN)).toBe(previous);
  });
});
