import { describe, expect, it, vi } from 'vitest';
import { GuitarController } from './GuitarController.js';
import {
  DEFAULT_GUITAR_ASSIGNMENT_STORAGE_KEY,
  loadGuitarChordAssignments,
  saveGuitarChordAssignments,
  type GuitarAssignmentStorage,
} from './GuitarChordAssignments.js';

function createStorage(initial: Record<string, string> = {}): GuitarAssignmentStorage {
  const values = new Map(Object.entries(initial));
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
  };
}

function createGuitar(): GuitarController {
  return new GuitarController({ sourceId: 'test-guitar', emit: vi.fn() });
}

describe('GuitarChordAssignments', () => {
  it('saves and restores all six assigned chord IDs', () => {
    const storage = createStorage();
    const source = createGuitar();
    source.assignChord(0, 'am');
    source.assignChord(1, 'fmaj7');
    source.assignChord(2, 'g7');
    expect(saveGuitarChordAssignments(source, DEFAULT_GUITAR_ASSIGNMENT_STORAGE_KEY, storage)).toBe(true);

    const restored = createGuitar();
    expect(loadGuitarChordAssignments(restored, DEFAULT_GUITAR_ASSIGNMENT_STORAGE_KEY, storage)).toBe(true);
    expect(restored.chords.map(chord => chord.id)).toEqual(['am', 'fmaj7', 'g7', 'd', 'a', 'e']);
  });

  it('leaves defaults intact when stored data is malformed or incomplete', () => {
    const defaults = createGuitar().chords.map(chord => chord.id);
    for (const raw of ['not-json', '["am"]', '["am","f","g","d","a","unknown"]']) {
      const storage = createStorage({ [DEFAULT_GUITAR_ASSIGNMENT_STORAGE_KEY]: raw });
      const guitar = createGuitar();
      expect(loadGuitarChordAssignments(guitar, DEFAULT_GUITAR_ASSIGNMENT_STORAGE_KEY, storage)).toBe(false);
      expect(guitar.chords.map(chord => chord.id)).toEqual(defaults);
    }
  });

  it('returns false rather than breaking when browser storage is unavailable', () => {
    const guitar = createGuitar();
    const unavailable: GuitarAssignmentStorage = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    expect(loadGuitarChordAssignments(guitar, 'test', unavailable)).toBe(false);
    expect(saveGuitarChordAssignments(guitar, 'test', unavailable)).toBe(false);
  });
});
