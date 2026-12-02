import { describe, expect, it, vi } from 'vitest';
import { GuitarController } from './GuitarController.js';

describe('GuitarController', () => {
  it('selects one of six chord buttons and emits chord notes on a strum', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 1 });
    guitar.selectChord('c');
    guitar.strum(undefined, 0.8, 1);
    expect(emit).toHaveBeenCalledTimes(10);
    expect(emit.mock.calls[0]?.[0]).toMatchObject({ kind: 'note-on', pitch: 48, velocity: 0.8 });
    expect(emit.mock.calls[1]?.[0]).toMatchObject({ kind: 'note-off' });
  });
  it('recognizes a fast swipe and rejects a short movement', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 1 });
    guitar.beginStrum(0, 0, 1);
    expect(guitar.endStrum(0.01, 0.01, 1.1)).toBeUndefined();
    guitar.beginStrum(0, 0, 1);
    expect(guitar.endStrum(0, 0.3, 1.15)?.direction).toBe('down');
    expect(emit).toHaveBeenCalled();
  });
  it('maps individual string and fret positions to chromatic MIDI notes', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 2 });
    expect(guitar.noteAt(0, 0)).toBe(40);
    expect(guitar.noteAt(5, 0)).toBe(64);
    guitar.setFret(0, 3);
    guitar.setFret(5, 12);
    expect(guitar.getFret(0)).toBe(3);
    expect(guitar.pluckString(0, 0.8, 2)).toBe(43);
    expect(guitar.pluckString(5, 0.8, 2)).toBe(76);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ kind: 'note-on', pitch: 43 }));
    expect(() => guitar.setFret(6, 1)).toThrow(/string must be between/);
    expect(() => guitar.setFret(0, 25)).toThrow(/fret must be between/);
  });
  it('can pluck an explicitly selected fret without changing the chord selector', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 3 });
    expect(guitar.pluckFret(1, 2, 0.6, 3)).toBe(47);
    expect(guitar.selectedChord.id).toBe('open');
    expect(guitar.getFret(1)).toBe(2);
  });
  it('shortens note gates while palm muted without changing velocity', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 4 });
    guitar.setPalmMuted(true);
    expect(guitar.isPalmMuted).toBe(true);
    guitar.pluckString(0, 0.7, 4);
    expect(emit.mock.calls[0]?.[0]).toMatchObject({ kind: 'note-on', velocity: 0.7, timestamp: 4 });
    expect(emit.mock.calls[1]?.[0]).toMatchObject({ kind: 'note-off', timestamp: 4.085 });
    emit.mockClear();
    guitar.setPalmMuted(false);
    expect(guitar.isPalmMuted).toBe(false);
    guitar.pluckString(0, 0.7, 5);
    expect(emit.mock.calls[1]?.[0]).toMatchObject({ kind: 'note-off', timestamp: 5.34 });
  });
  it('applies palm muting to strummed notes as well as individual plucks', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 6 });
    guitar.setPalmMuted(true);
    guitar.strum(undefined, 0.8, 6);
    expect(emit.mock.calls[1]?.[0]).toMatchObject({ kind: 'note-off', timestamp: 6.075 });
  });
  it('allows chord assignments and rejects invalid buttons', () => {
    const guitar = new GuitarController({ sourceId: 'g', emit: () => undefined });
    guitar.assignChord(5, 'c');
    guitar.selectChord('c');
    expect(guitar.selectedChord.name).toBe('C');
    expect(() => guitar.assignChord(6, 'c')).toThrow(/between 0 and 5/);
  });
});
