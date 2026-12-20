import type { GuitarController } from './GuitarController.js';

export interface GuitarAssignmentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const DEFAULT_GUITAR_ASSIGNMENT_STORAGE_KEY = 'vibe-wizard:guitar-chord-assignments:v1';

/**
 * Restores all six performance-pad assignments as one validated unit.
 * Unknown IDs or malformed data leave the controller's built-in defaults intact.
 */
export function loadGuitarChordAssignments(
  guitar: GuitarController,
  key = DEFAULT_GUITAR_ASSIGNMENT_STORAGE_KEY,
  storage?: GuitarAssignmentStorage,
): boolean {
  try {
    const target = storage ?? globalThis.localStorage;
    const raw = target.getItem(key);
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length !== 6) return false;
    const ids = parsed as unknown[];
    const knownIds = new Set(guitar.chordLibrary.map(chord => chord.id));
    if (!ids.every(id => typeof id === 'string' && knownIds.has(id))) return false;
    ids.forEach((id, index) => guitar.assignChord(index, id as string));
    return true;
  } catch {
    // Storage can be disabled or unavailable (for example, in a private context).
    return false;
  }
}

/** Saves only stable chord IDs; voicings continue to come from the versioned chord library. */
export function saveGuitarChordAssignments(
  guitar: GuitarController,
  key = DEFAULT_GUITAR_ASSIGNMENT_STORAGE_KEY,
  storage?: GuitarAssignmentStorage,
): boolean {
  try {
    const target = storage ?? globalThis.localStorage;
    target.setItem(key, JSON.stringify(guitar.chords.map(chord => chord.id)));
    return true;
  } catch {
    return false;
  }
}
