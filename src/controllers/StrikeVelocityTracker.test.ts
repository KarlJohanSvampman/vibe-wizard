import { describe, expect, it } from 'vitest';
import { MIN_STRIKE_VELOCITY } from './StrikeVelocity.js';
import { StrikeVelocityTracker } from './StrikeVelocityTracker.js';

describe('StrikeVelocityTracker', () => {
  it('uses the first sample only as a baseline', () => {
    const tracker = new StrikeVelocityTracker();
    expect(tracker.update(1, 0)).toBe(MIN_STRIKE_VELOCITY);
    expect(tracker.update(1, 1 / 60)).toBe(MIN_STRIKE_VELOCITY);
  });

  it('responds to downward strikes and ignores upward movement', () => {
    const tracker = new StrikeVelocityTracker();
    tracker.update(1, 0);
    const downward = tracker.update(0.985, 1 / 60);
    expect(downward).toBeGreaterThan(MIN_STRIKE_VELOCITY);

    tracker.update(1, 2 / 60);
    const upward = tracker.update(1.015, 3 / 60);
    // The impact peak is intentionally retained for a few frames so delayed
    // collision detection does not lose the strike's velocity.
    expect(upward).toBe(downward);

    const decayed = tracker.update(1.015, 6 / 60);
    expect(decayed).toBeLessThan(downward);
  });

  it('holds a recent impact peak briefly for delayed contact detection', () => {
    const tracker = new StrikeVelocityTracker();
    tracker.update(1, 0);
    const impact = tracker.update(0.97, 1 / 60);
    const nextFrame = tracker.update(0.97, 2 / 60);
    expect(impact).toBeGreaterThan(MIN_STRIKE_VELOCITY);
    expect(nextFrame).toBeGreaterThan(MIN_STRIKE_VELOCITY);
  });

  it('re-baselines after a tracking gap instead of generating a false strike', () => {
    const tracker = new StrikeVelocityTracker();
    tracker.update(1, 0);
    expect(tracker.update(0.8, 0.2)).toBe(MIN_STRIKE_VELOCITY);
    expect(tracker.update(0.79, 0.216)).toBeGreaterThan(MIN_STRIKE_VELOCITY);
  });

  it('resets safely for invalid samples and supports explicit reset', () => {
    const tracker = new StrikeVelocityTracker();
    tracker.update(1, 0);
    expect(tracker.update(Number.NaN, 0.016)).toBe(MIN_STRIKE_VELOCITY);
    expect(tracker.update(0.5, 0.032)).toBe(MIN_STRIKE_VELOCITY);
    tracker.reset();
    expect(tracker.update(0.4, 0.048)).toBe(MIN_STRIKE_VELOCITY);
  });

  it('does not let duplicate timestamps corrupt the next valid velocity sample', () => {
    const tracker = new StrikeVelocityTracker();
    tracker.update(1, 1);
    expect(tracker.update(0.8, 1)).toBe(MIN_STRIKE_VELOCITY);
    expect(tracker.update(0.985, 1 + 1 / 60)).toBeGreaterThan(MIN_STRIKE_VELOCITY);
  });

  it('does not let backwards timestamps corrupt the next valid velocity sample', () => {
    const tracker = new StrikeVelocityTracker();
    tracker.update(1, 1);
    expect(tracker.update(0.8, 0.9)).toBe(MIN_STRIKE_VELOCITY);
    expect(tracker.update(0.985, 1 + 1 / 60)).toBeGreaterThan(MIN_STRIKE_VELOCITY);
  });
});
