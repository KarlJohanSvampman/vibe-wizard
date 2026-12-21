import { describe, expect, it, vi } from 'vitest';
import { GuitarController } from './GuitarController.js';

describe('GuitarController Guitar-Hero chord voicings', () => {
  it('strums only the selected chord tones on their assigned strings', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 1 });
    guitar.selectChord('c');
    const pitches = guitar.strum(undefined, 0.8, 1);
    expect(pitches).toEqual([48, 52, 55, 60, 64]);
    expect(emit.mock.calls.filter(call => call[0].kind === 'note-on')).toHaveLength(5);
    expect(emit.mock.calls[0]?.[0]).toMatchObject({ kind: 'note-on', pitch: 48, velocity: 0.8 });
  });
  it('keeps muted strings silent when individually plucked', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 2 });
    guitar.selectChord('c');
    expect(guitar.pluckString(0, 0.8, 2)).toBeUndefined();
    expect(guitar.pluckString(1, 0.8, 2)).toBe(48);
    expect(emit.mock.calls.filter(call => call[0].kind === 'note-on')).toHaveLength(1);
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
  it('maps physical string and fret positions to chromatic MIDI notes', () => {
    const guitar = new GuitarController({ sourceId: 'guitar', emit: () => undefined, now: () => 2 });
    expect(guitar.noteAt(0, 0)).toBe(40);
    expect(guitar.noteAt(5, 0)).toBe(64);
    guitar.setFret(0, 3);
    expect(guitar.getFret(0)).toBe(3);
    expect(() => guitar.setFret(6, 1)).toThrow(/string must be between/);
    expect(() => guitar.setFret(0, 25)).toThrow(/fret must be between/);
  });
  it('supports six assignable fret buttons and validates assignments', () => {
    const guitar = new GuitarController({ sourceId: 'g', emit: () => undefined });
    guitar.assignChord(5, 'am');
    guitar.holdFret(5);
    expect(guitar.selectedChord.id).toBe('am');
    expect(guitar.selectedButton).toBe(5);
    expect(() => guitar.assignChord(6, 'c')).toThrow(/between 0 and 5/);
    expect(() => guitar.selectChord('not-a-chord')).toThrow(/not assigned/);
  });
  it('keeps selection tied to the performance button when that button is reassigned', () => {
    const guitar = new GuitarController({ sourceId: 'g', emit: () => undefined });
    guitar.holdFret(2);
    expect(guitar.selectedChord.id).toBe('g');
    guitar.assignChord(2, 'dm');
    expect(guitar.selectedChord.id).toBe('dm');
    expect(guitar.selectedButton).toBe(2);
  });
  it('uses the requested strum direction to reverse string order', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'g', emit, now: () => 1 });
    guitar.selectChord('c');
    guitar.strum(undefined, 0.8, 1, 'up');
    expect(emit.mock.calls.filter(call => call[0].kind === 'note-on').map(call => call[0].pitch)).toEqual([64, 60, 55, 52, 48]);
  });
  it('shortens note gates while palm muted without changing velocity', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 4 });
    guitar.setPalmMuted(true);
    guitar.pluckString(0, 0.7, 4);
    expect(emit.mock.calls[0]?.[0]).toMatchObject({ kind: 'note-on', velocity: 0.7, timestamp: 4 });
    expect(emit.mock.calls[1]?.[0]).toMatchObject({ kind: 'note-off', timestamp: 4.075, releaseSeconds: 0.035 });
  });
  it('plays hammer-ons and pull-offs as connected same-string note transitions', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 1 });
    expect(guitar.holdFrettedNote(0, 3, 0.8, 1)).toBe(43);
    expect(guitar.hammerOn(0, 5, 0.6, 1.1)).toBe(45);
    expect(guitar.pullOff(0, 2, 0.5, 1.2)).toBe(42);
    const events = emit.mock.calls.map(call => call[0]);
    expect(events.filter(event => event.kind === 'note-on').map(event => event.pitch)).toEqual([43, 45, 42]);
    expect(events.filter(event => event.kind === 'note-off')).toHaveLength(2);
    expect(events.filter(event => event.kind === 'note-off').every(event => event.timestamp === 1.1 || event.timestamp === 1.2)).toBe(true);
    expect(guitar.getFret(0)).toBe(2);
    guitar.releaseFrettedString(0, 1.3);
    expect(emit.mock.calls[emit.mock.calls.length - 1]?.[0]).toMatchObject({ kind: 'note-off', timestamp: 1.3 });
  });

  it('rejects legato transitions without a held note or in the wrong fret direction', () => {
    const guitar = new GuitarController({ sourceId: 'g', emit: () => undefined });
    expect(guitar.hammerOn(0, 2)).toBeUndefined();
    guitar.holdFrettedNote(0, 5);
    expect(guitar.hammerOn(0, 4)).toBeUndefined();
    expect(guitar.pullOff(0, 6)).toBeUndefined();
  });

  it('provides a broad chord library with explicit six-string voicings', () => {
    const guitar = new GuitarController({ sourceId: 'g', emit: () => undefined });
    expect(guitar.chordLibrary.length).toBeGreaterThanOrEqual(20);
    for (const item of guitar.chordLibrary) {
      expect(item.stringNotes).toHaveLength(6);
      expect(item.midiNotes).toEqual(item.stringNotes.filter(note => note !== null));
    }
  });
});


describe('GuitarController articulation release', () => {
  it('uses a short release for palm-muted plucks and a longer release when open', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 1 });
    guitar.pluckString(0, 0.7, 1);
    expect(emit.mock.calls[1]?.[0]).toMatchObject({ kind: 'note-off', releaseSeconds: 0.14 });
    guitar.setPalmMuted(true);
    guitar.pluckString(0, 0.7, 2);
    expect(emit.mock.calls[3]?.[0]).toMatchObject({ kind: 'note-off', timestamp: 2.075, releaseSeconds: 0.035 });
  });
});


describe('GuitarController fretboard interaction', () => {
  it('plays the selected physical string and fret and remembers the fret position', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 3 });
    expect(guitar.pluckFret(2, 5, 0.78, 3)).toBe(55);
    expect(guitar.getFret(2)).toBe(5);
    expect(emit.mock.calls[0]?.[0]).toMatchObject({ kind: 'note-on', pitch: 55, velocity: 0.78, timestamp: 3 });
    expect(emit.mock.calls[1]?.[0]).toMatchObject({ kind: 'note-off', timestamp: 3.34 });
  });
});


describe('GuitarController sustained fret presses', () => {
  it('keeps a fretted note active until the string is released', () => {
    const emit = vi.fn();
    const guitar = new GuitarController({ sourceId: 'guitar', emit, now: () => 5 });
    expect(guitar.holdFrettedNote(1, 3, 0.8, 5)).toBe(48);
    expect(emit.mock.calls.map(call => call[0].kind)).toEqual(['note-on']);
    guitar.releaseFrettedString(1, 5.6);
    expect(emit.mock.calls.map(call => call[0].kind)).toEqual(['note-on', 'note-off']);
    expect(emit.mock.calls[1]?.[0]).toMatchObject({ kind: 'note-off', timestamp: 5.6, releaseSeconds: 0.14 });
  });
});
