import { describe, expect, it } from 'vitest';
import {
  normalizeTurntableScratchPoint,
  resolveTurntablePinch,
} from './TurntableScratchMapping.js';

describe('normalizeTurntableScratchPoint', () => {
  it('maps the left, centre and right of the record to normalized positions', () => {
    expect(normalizeTurntableScratchPoint({ x: -0.3, y: 0.12, z: 0 })).toBe(0);
    expect(normalizeTurntableScratchPoint({ x: 0, y: 0.12, z: 0 })).toBe(0.5);
    expect(normalizeTurntableScratchPoint({ x: 0.3, y: 0.12, z: 0 })).toBe(1);
  });

  it('rejects points outside the circular record rather than its old square hitbox', () => {
    expect(normalizeTurntableScratchPoint({ x: 0.29, y: 0.12, z: 0.12 })).toBeNull();
    expect(normalizeTurntableScratchPoint({ x: 0, y: 0.12, z: 0.31 })).toBeNull();
  });

  it('rejects hovering above or below the platter and invalid coordinates', () => {
    expect(normalizeTurntableScratchPoint({ x: 0, y: 0.079, z: 0 })).toBeNull();
    expect(normalizeTurntableScratchPoint({ x: 0, y: 0.221, z: 0 })).toBeNull();
    expect(normalizeTurntableScratchPoint({ x: Number.NaN, y: 0.12, z: 0 })).toBeNull();
  });
});

describe('resolveTurntablePinch', () => {
  it('uses a tighter threshold to engage than to release', () => {
    expect(resolveTurntablePinch(0.034, false)).toBe(true);
    expect(resolveTurntablePinch(0.04, false)).toBe(false);
    expect(resolveTurntablePinch(0.04, true)).toBe(true);
    expect(resolveTurntablePinch(0.051, true)).toBe(false);
  });

  it('rejects invalid thresholds and distances', () => {
    expect(resolveTurntablePinch(Number.NaN, false)).toBe(false);
    expect(resolveTurntablePinch(0.02, false, 0.05, 0.04)).toBe(false);
  });
});
