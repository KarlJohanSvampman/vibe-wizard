import { describe, expect, it } from 'vitest';
import { findSampleZoneOverlaps } from './SampleZoneDiagnostics.js';

describe('findSampleZoneOverlaps', () => {
  it('reports the intersecting key and velocity region', () => {
    expect(findSampleZoneOverlaps([
      { lowNote: 36, highNote: 60, lowVelocity: 1, highVelocity: 80 },
      { lowNote: 54, highNote: 72, lowVelocity: 64, highVelocity: 127 },
    ])).toEqual([{
      firstIndex: 0,
      secondIndex: 1,
      keyRange: [54, 60],
      velocityRange: [64, 80],
    }]);
  });

  it('does not report zones with disjoint key ranges', () => {
    expect(findSampleZoneOverlaps([
      { lowNote: 0, highNote: 40 },
      { lowNote: 41, highNote: 80 },
    ])).toEqual([]);
  });

  it('does not report zones with disjoint velocity ranges', () => {
    expect(findSampleZoneOverlaps([
      { lowNote: 40, highNote: 80, lowVelocity: 1, highVelocity: 63 },
      { lowNote: 40, highNote: 80, lowVelocity: 64, highVelocity: 127 },
    ])).toEqual([]);
  });

  it('treats zones in the same round-robin group as intentional alternatives', () => {
    expect(findSampleZoneOverlaps([
      { lowNote: 40, highNote: 80, roundRobinGroup: 'snare-hit' },
      { lowNote: 40, highNote: 80, roundRobinGroup: 'snare-hit' },
      { lowNote: 40, highNote: 80, roundRobinGroup: 'other' },
    ])).toEqual([{
      firstIndex: 0,
      secondIndex: 2,
      keyRange: [40, 80],
      velocityRange: [1, 127],
    }, {
      firstIndex: 1,
      secondIndex: 2,
      keyRange: [40, 80],
      velocityRange: [1, 127],
    }]);
  });

  it('uses the full MIDI range for legacy zones without explicit bounds', () => {
    expect(findSampleZoneOverlaps([{}, { lowNote: 48, highNote: 60 }])).toEqual([{
      firstIndex: 0,
      secondIndex: 1,
      keyRange: [48, 60],
      velocityRange: [1, 127],
    }]);
  });
});
