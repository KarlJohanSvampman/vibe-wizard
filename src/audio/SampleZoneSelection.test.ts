import { describe, expect, it } from 'vitest';
import { selectSampleRoot } from './SampleZoneSelection.js';

describe('selectSampleRoot', () => {
  it('prefers a zone whose explicit key range covers the played note', () => {
    const selected = selectSampleRoot([
      [48, [{ lowNote: 36, highNote: 53 }]],
      [60, [{ lowNote: 54, highNote: 71 }]],
      [72, [{ lowNote: 72, highNote: 95 }]],
    ] as const, 57);
    expect(selected?.[0]).toBe(60);
  });
  it('falls back to the nearest root for legacy zones without key bounds', () => {
    const selected = selectSampleRoot([[48, [{}]], [60, [{}]], [72, [{}]]] as const, 68);
    expect(selected?.[0]).toBe(72);
  });
  it('returns undefined for empty mappings and non-finite pitches', () => {
    expect(selectSampleRoot([], 60)).toBeUndefined();
    expect(selectSampleRoot([[60, [{}]]] as const, Number.NaN)).toBeUndefined();
  });
});
