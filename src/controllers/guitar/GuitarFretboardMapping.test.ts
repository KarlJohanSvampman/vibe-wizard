import { describe, expect, it } from 'vitest';
import {
  GUITAR_DEPTH_HYSTERESIS, GUITAR_FRET_MARKERS, guitarFretCenter, guitarFretMarkerCenter, mapGuitarFretboardPosition, resolveGuitarFret, resolveGuitarString,
} from './GuitarFretboardMapping.js';

describe('VR guitar fretboard mapping', () => {
  it('maps all twelve fret centers to their intended frets', () => {
    for (let fret = 0; fret <= 12; fret += 1) {
      expect(resolveGuitarFret(guitarFretCenter(fret))).toBe(fret);
    }
  });

  it('maps the octave fret to the end of the playable neck', () => {
    expect(guitarFretCenter(12)).toBeCloseTo(0.07, 8);
    expect(resolveGuitarFret(guitarFretCenter(12))).toBe(12);
  });

  it('defines standard position markers and an octave double marker', () => {
    expect(GUITAR_FRET_MARKERS).toEqual([3, 5, 7, 9, 12]);
    for (const fret of GUITAR_FRET_MARKERS) {
      const lower = fret === 12 ? guitarFretCenter(11) : guitarFretCenter(fret);
      const upper = fret === 12 ? guitarFretCenter(12) : guitarFretCenter(fret + 1);
      const marker = guitarFretMarkerCenter(fret);
      expect(marker).toBeCloseTo((lower + upper) / 2, 8);
      expect(marker).toBeGreaterThan(Math.min(lower, upper));
      expect(marker).toBeLessThan(Math.max(lower, upper));
    }
  });

  it('keeps the active fret stable around a fret boundary', () => {
    const boundary = (guitarFretCenter(2) + guitarFretCenter(3)) / 2;
    expect(resolveGuitarFret(boundary + 0.004, 2)).toBe(2);
    expect(resolveGuitarFret(boundary - 0.004, 2)).toBe(2);
    expect(resolveGuitarFret(boundary - 0.02, 2)).toBe(3);
    expect(resolveGuitarFret(boundary + 0.02, 3)).toBe(2);
  });

  it('keeps the active string through small lateral tracking drift', () => {
    const stringOneX = -0.027;
    expect(resolveGuitarString(stringOneX + 0.010, 1)).toBe(1);
    expect(resolveGuitarString(stringOneX + 0.015, 1)).toBe(2);
    expect(resolveGuitarString(0.20, 1)).toBeUndefined();
  });

  it('maps only fingertip positions within the playable neck bounds', () => {
    expect(mapGuitarFretboardPosition(-0.027, guitarFretCenter(4), 0.08)).toEqual({ stringIndex: 1, fret: 4 });
    expect(mapGuitarFretboardPosition(-0.027, guitarFretCenter(4), 0.20)).toBeUndefined();
    expect(mapGuitarFretboardPosition(0.2, guitarFretCenter(4), 0.08)).toBeUndefined();
  });

  it('resets fret hysteresis when changing strings', () => {
    const mapped = mapGuitarFretboardPosition(0.027, guitarFretCenter(1), 0.08, 1, 7);
    expect(mapped).toEqual({ stringIndex: 4, fret: 1 });
  });

  it('allows small depth drift while fretting but keeps initial entry bounds strict', () => {
    const x = -0.027;
    const y = guitarFretCenter(4);
    const margin = GUITAR_DEPTH_HYSTERESIS;
    expect(mapGuitarFretboardPosition(x, y, 0.015 - margin / 2, 1, 4)).toEqual({ stringIndex: 1, fret: 4 });
    expect(mapGuitarFretboardPosition(x, y, 0.16 + margin / 2, 1, 4)).toEqual({ stringIndex: 1, fret: 4 });
    expect(mapGuitarFretboardPosition(x, y, 0.015 - margin / 2)).toBeUndefined();
    expect(mapGuitarFretboardPosition(x, y, 0.16 + margin / 2)).toBeUndefined();
    expect(mapGuitarFretboardPosition(x, y, 0.015 - margin - 0.001, 1, 4)).toBeUndefined();
    expect(mapGuitarFretboardPosition(x, y, 0.16 + margin + 0.001, 1, 4)).toBeUndefined();
  });
});
