import { describe, expect, it } from 'vitest';
import { frettedVelocityToCutoff } from './FrettedVelocity.js';

describe('fretted velocity response', () => {
  it('opens the tone filter as playing velocity increases', () => {
    expect(frettedVelocityToCutoff(0.2)).toBeLessThan(frettedVelocityToCutoff(0.5));
    expect(frettedVelocityToCutoff(0.5)).toBeLessThan(frettedVelocityToCutoff(1));
  });

  it('clamps out-of-range and non-finite velocity values safely', () => {
    expect(frettedVelocityToCutoff(-1)).toBe(frettedVelocityToCutoff(0));
    expect(frettedVelocityToCutoff(2)).toBe(frettedVelocityToCutoff(1));
    expect(frettedVelocityToCutoff(Number.NaN)).toBe(frettedVelocityToCutoff(0));
  });
});
