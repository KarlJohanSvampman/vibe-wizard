import { describe, expect, it } from 'vitest';
import { mapStrikeVelocity, MIN_STRIKE_VELOCITY } from './StrikeVelocity.js';

describe('mapStrikeVelocity', () => {
  it('keeps gentle touches audible', () => {
    expect(mapStrikeVelocity(0)).toBe(MIN_STRIKE_VELOCITY);
    expect(mapStrikeVelocity(0.01)).toBeGreaterThan(MIN_STRIKE_VELOCITY);
  });
  it('increases monotonically with downward speed', () => {
    expect(mapStrikeVelocity(0.5)).toBeGreaterThan(mapStrikeVelocity(0.2));
    expect(mapStrikeVelocity(1)).toBeGreaterThan(mapStrikeVelocity(0.5));
  });
  it('clamps negative and excessive speeds', () => {
    expect(mapStrikeVelocity(-2)).toBe(MIN_STRIKE_VELOCITY);
    expect(mapStrikeVelocity(100)).toBe(1);
  });
  it('handles invalid measurements safely', () => {
    expect(mapStrikeVelocity(Number.NaN)).toBe(MIN_STRIKE_VELOCITY);
    expect(mapStrikeVelocity(Number.POSITIVE_INFINITY)).toBe(MIN_STRIKE_VELOCITY);
  });
});
