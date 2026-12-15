import { describe, expect, it } from 'vitest';
import { detectGuitarSpatialGesture } from './GuitarSpatialGesture.js';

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
