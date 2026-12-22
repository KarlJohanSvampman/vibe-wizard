import { describe, expect, it } from 'vitest';
import { detectGuitarSpatialGesture, GuitarSpatialGestureTracker } from './GuitarSpatialGesture.js';

describe('VR guitar spatial gesture detection', () => {
  it('recognizes downstrokes and upstrokes with speed-sensitive velocity', () => {
    const down = detectGuitarSpatialGesture(
      { x: -0.06, y: 0.2, z: 0.1 },
      { x: -0.02, y: 0.205, z: 0.102 },
      0.04,
    );
    const up = detectGuitarSpatialGesture(
      { x: 0.04, y: 0.2, z: 0.1 },
      { x: -0.01, y: 0.202, z: 0.101 },
      0.04,
    );
    expect(down).toMatchObject({ type: 'strum', direction: 'down' });
    expect(up).toMatchObject({ type: 'strum', direction: 'up' });
    if (down?.type === 'strum' && up?.type === 'strum') {
      expect(up.velocity).toBeGreaterThan(down.velocity);
    }
  });

  it('recognizes an individual string pluck and maps all six string lanes', () => {
    for (let stringIndex = 0; stringIndex < 6; stringIndex += 1) {
      const x = (stringIndex - 2.5) * 0.018;
      expect(detectGuitarSpatialGesture(
        { x, y: 0.4, z: 0.08 },
        { x: x + 0.001, y: 0.401, z: 0.11 },
        0.05,
      )).toMatchObject({ type: 'pluck', stringIndex });
    }
  });

  it('rejects tracking jitter, slow drifts, and gestures outside the playable string area', () => {
    expect(detectGuitarSpatialGesture(
      { x: 0, y: 0.2, z: 0.1 }, { x: 0.005, y: 0.201, z: 0.101 }, 0.04,
    )).toBeUndefined();
    expect(detectGuitarSpatialGesture(
      { x: -0.05, y: 0.2, z: 0.1 }, { x: 0, y: 0.2, z: 0.1 }, 0.3,
    )).toBeUndefined();
    expect(detectGuitarSpatialGesture(
      { x: 0.2, y: 0.4, z: 0.08 }, { x: 0.201, y: 0.4, z: 0.12 }, 0.05,
    )).toBeUndefined();
  });

  it('clamps velocity to a useful range for very slow and very fast tracked movement', () => {
    const slow = detectGuitarSpatialGesture(
      { x: 0, y: 0.2, z: 0.1 }, { x: 0.03, y: 0.2, z: 0.1 }, 0.2,
    );
    const fast = detectGuitarSpatialGesture(
      { x: 0, y: 0.2, z: 0.1 }, { x: 0.08, y: 0.2, z: 0.1 }, 0.02,
    );
    expect(slow?.type === 'strum' ? slow.velocity : 0).toBeGreaterThanOrEqual(0.08);
    expect(fast?.type === 'strum' ? fast.velocity : 0).toBe(1);
  });
});


describe('VR guitar spatial gesture tracking across XR frames', () => {
  it('accumulates small per-frame movements into one deliberate strum', () => {
    const tracker = new GuitarSpatialGestureTracker();
    expect(tracker.update({ x: -0.06, y: 0.2, z: 0.1 }, 1)).toBeUndefined();
    expect(tracker.update({ x: -0.052, y: 0.2, z: 0.1 }, 1.02)).toBeUndefined();
    expect(tracker.update({ x: -0.044, y: 0.201, z: 0.1 }, 1.04)).toBeUndefined();
    expect(tracker.update({ x: -0.036, y: 0.201, z: 0.1 }, 1.06)).toBeUndefined();
    expect(tracker.update({ x: -0.028, y: 0.202, z: 0.1 }, 1.08)).toMatchObject({
      type: 'strum',
      direction: 'down',
    });
  });

  it('re-arms after a gesture and does not emit it repeatedly', () => {
    const tracker = new GuitarSpatialGestureTracker();
    tracker.update({ x: -0.06, y: 0.2, z: 0.1 }, 2);
    const gesture = tracker.update({ x: -0.02, y: 0.2, z: 0.1 }, 2.04);
    expect(gesture?.type).toBe('strum');
    expect(tracker.update({ x: -0.015, y: 0.2, z: 0.1 }, 2.06)).toBeUndefined();
  });

  it('re-baselines after a stale interval and resets when tracking is lost', () => {
    const tracker = new GuitarSpatialGestureTracker();
    tracker.update({ x: 0, y: 0.2, z: 0.1 }, 3);
    expect(tracker.update({ x: 0.06, y: 0.2, z: 0.1 }, 3.3)).toBeUndefined();
    expect(tracker.update({ x: 0.09, y: 0.2, z: 0.1 }, 3.34)).toMatchObject({ type: 'strum' });
    tracker.reset();
    expect(tracker.update({ x: 0.1, y: 0.2, z: 0.1 }, 3.4)).toBeUndefined();
  });
});


describe('VR guitar gesture re-arming', () => {
  it('does not retrigger during one continuous sweep in the same direction', () => {
    const tracker = new GuitarSpatialGestureTracker();
    tracker.update({ x: -0.08, y: 0.2, z: 0.1 }, 4);
    expect(tracker.update({ x: -0.04, y: 0.2, z: 0.1 }, 4.04)).toMatchObject({ type: 'strum' });
    expect(tracker.update({ x: 0, y: 0.2, z: 0.1 }, 4.08)).toBeUndefined();
    expect(tracker.update({ x: 0.04, y: 0.2, z: 0.1 }, 4.12)).toBeUndefined();
  });

  it('re-arms after the hand moves back, allowing the next deliberate stroke', () => {
    const tracker = new GuitarSpatialGestureTracker();
    tracker.update({ x: -0.08, y: 0.2, z: 0.1 }, 5);
    expect(tracker.update({ x: -0.04, y: 0.2, z: 0.1 }, 5.04)).toMatchObject({ type: 'strum', direction: 'down' });
    expect(tracker.update({ x: -0.06, y: 0.2, z: 0.1 }, 5.06)).toBeUndefined();
    expect(tracker.update({ x: -0.02, y: 0.2, z: 0.1 }, 5.10)).toMatchObject({ type: 'strum', direction: 'down' });
  });

  it('clears the re-arm lock when tracking is explicitly reset', () => {
    const tracker = new GuitarSpatialGestureTracker();
    tracker.update({ x: -0.08, y: 0.2, z: 0.1 }, 6);
    tracker.update({ x: -0.04, y: 0.2, z: 0.1 }, 6.04);
    tracker.reset();
    expect(tracker.update({ x: 0, y: 0.2, z: 0.1 }, 6.1)).toBeUndefined();
    expect(tracker.update({ x: 0.04, y: 0.2, z: 0.1 }, 6.14)).toMatchObject({ type: 'strum' });
  });
});
