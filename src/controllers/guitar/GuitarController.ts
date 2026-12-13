import type { MusicalEvent } from '../../audio/events.js';

export type GuitarStringNote = number | null;
export interface GuitarChord {
  readonly id: string;
  readonly name: string;
  /** Six MIDI pitches, low E to high E. null means that string is muted. */
  readonly stringNotes: readonly [GuitarStringNote, GuitarStringNote, GuitarStringNote, GuitarStringNote, GuitarStringNote, GuitarStringNote];
  /** Flattened playable pitches, retained for consumers that display chord tones. */
  readonly midiNotes: readonly number[];
}
export interface GuitarControllerOptions {
  readonly sourceId: string;
  readonly emit: (event: MusicalEvent) => void;
  readonly now?: () => number;
  readonly minimumSwipeDistance?: number;
  readonly maximumSwipeMs?: number;
}
export interface StrumResult {
  readonly direction: 'down' | 'up';
  readonly intensity: number;
  readonly velocity: number;
  readonly chord: GuitarChord;
  readonly stringPitches: readonly number[];
}

const chord = (id: string, name: string, notes: GuitarChord['stringNotes']): GuitarChord => ({
  id, name, stringNotes: notes, midiNotes: notes.filter((note): note is number => note !== null),
});

/** Chord voicings are explicit per-string arrangements; null strings are never sounded. */
export const GUITAR_CHORD_LIBRARY: readonly GuitarChord[] = [
  chord('open', 'Open tuning', [40, 45, 50, 55, 59, 64]),
  chord('c', 'C major', [null, 48, 52, 55, 60, 64]),
  chord('g', 'G major', [43, 47, 50, 55, 59, 67]),
  chord('d', 'D major', [null, null, 50, 57, 62, 66]),
  chord('a', 'A major', [null, 45, 52, 57, 61, 64]),
  chord('e', 'E major', [40, 47, 52, 56, 59, 64]),
  chord('am', 'A minor', [null, 45, 52, 57, 60, 64]),
  chord('em', 'E minor', [40, 47, 52, 55, 59, 64]),
  chord('dm', 'D minor', [null, null, 50, 57, 62, 65]),
  chord('f', 'F major', [41, 48, 53, 57, 60, 65]),
  chord('fmaj7', 'F major 7', [41, 48, 52, 57, 60, 64]),
  chord('cmaj7', 'C major 7', [null, 48, 52, 55, 59, 64]),
  chord('g7', 'G7', [43, 47, 50, 53, 59, 65]),
  chord('d7', 'D7', [null, null, 50, 54, 60, 62]),
  chord('a7', 'A7', [null, 45, 52, 55, 61, 64]),
  chord('am7', 'A minor 7', [null, 45, 52, 55, 60, 64]),
  chord('e7', 'E7', [40, 47, 50, 56, 59, 64]),
  chord('dsus2', 'D sus2', [null, null, 50, 57, 57, 62]),
  chord('dsus4', 'D sus4', [null, null, 50, 57, 62, 67]),
  chord('cadd9', 'C add9', [null, 48, 52, 55, 62, 64]),
  chord('a5', 'A5 power', [45, 52, 57, null, null, null]),
  chord('e5', 'E5 power', [40, 47, 52, null, null, null]),
];

export class GuitarController {
  readonly chordLibrary = GUITAR_CHORD_LIBRARY;
  /** Six independently assignable Guitar-Hero-style fret buttons. */
  readonly chords: GuitarChord[] = [GUITAR_CHORD_LIBRARY[0]!, GUITAR_CHORD_LIBRARY[1]!, GUITAR_CHORD_LIBRARY[2]!, GUITAR_CHORD_LIBRARY[3]!, GUITAR_CHORD_LIBRARY[4]!, GUITAR_CHORD_LIBRARY[5]!];
  private selectedButtonIndex = 0;
  private activeNotes = new Set<string>();
  private readonly heldFrettedNotes = new Map<number, { noteId: string; fret: number; pitch: number }>();
  private swipeStart?: { x: number; y: number; time: number };
  private noteSequence = 0;
  private readonly openStringTuning = [40, 45, 50, 55, 59, 64] as const;
  private readonly pressedFrets = [0, 0, 0, 0, 0, 0];
  private palmMuted = false;
  private readonly now: () => number;

  constructor(private readonly options: GuitarControllerOptions) { this.now = options.now ?? (() => performance.now() / 1000); }
  get selectedChord(): GuitarChord { return this.chords[this.selectedButtonIndex] ?? this.chordLibrary[0]!; }
  get selectedButton(): number { return this.selectedButtonIndex; }
  selectChord(id: string): void {
    const assignedIndex = this.chords.findIndex(item => item.id === id);
    if (assignedIndex < 0) throw new Error('Chord is not assigned to a performance fret: ' + id);
    this.selectedButtonIndex = assignedIndex;
  }
  assignChord(buttonIndex: number, chordId: string): void {
    if (!Number.isInteger(buttonIndex) || buttonIndex < 0 || buttonIndex > 5) throw new Error('Guitar chord button must be between 0 and 5.');
    const item = this.chordLibrary.find(entry => entry.id === chordId);
    if (!item) throw new Error('Unknown guitar chord: ' + chordId);
    this.chords[buttonIndex] = item;
  }
  /** Hold/release one of the six Guitar-Hero-style fret buttons. */
  holdFret(buttonIndex: number): void {
    if (!Number.isInteger(buttonIndex) || buttonIndex < 0 || buttonIndex > 5) throw new Error('Guitar fret button must be between 0 and 5.');
    this.selectedButtonIndex = buttonIndex;
  }
  beginStrum(x: number, y: number, time = this.now()): void { this.swipeStart = { x, y, time }; }
  endStrum(x: number, y: number, time = this.now()): StrumResult | undefined {
    const start = this.swipeStart; this.swipeStart = undefined; if (!start) return;
    const dx = x - start.x, dy = y - start.y;
    const distance = Math.hypot(dx, dy), elapsed = Math.max(0.001, time - start.time);
    if (distance < (this.options.minimumSwipeDistance ?? 0.08) || elapsed * 1000 > (this.options.maximumSwipeMs ?? 700)) return;
    const intensity = Math.min(1, distance / 0.55);
    const velocity = Math.min(1, Math.max(0.12, intensity * (0.22 / elapsed)));
    const direction = dy >= 0 ? 'down' : 'up';
    const active = this.strum(this.selectedChord, velocity, time, direction);
    return { direction, intensity, velocity, chord: this.selectedChord, stringPitches: active };
  }
  setPalmMuted(muted: boolean): void { this.palmMuted = muted; }
  get isPalmMuted(): boolean { return this.palmMuted; }

  /** Legacy physical-fret mapping, used by the desktop fretboard editor. */
  setFret(stringIndex: number, fret: number): void {
    if (!Number.isInteger(stringIndex) || stringIndex < 0 || stringIndex > 5) throw new Error('Guitar string must be between 0 and 5.');
    if (!Number.isInteger(fret) || fret < 0 || fret > 24) throw new Error('Guitar fret must be between 0 and 24.');
    this.pressedFrets[stringIndex] = fret;
  }
  getFret(stringIndex: number): number {
    if (!Number.isInteger(stringIndex) || stringIndex < 0 || stringIndex > 5) throw new Error('Guitar string must be between 0 and 5.');
    return this.pressedFrets[stringIndex]!;
  }
  noteAt(stringIndex: number, fret = this.getFret(stringIndex)): number {
    if (!Number.isInteger(stringIndex) || stringIndex < 0 || stringIndex > 5) throw new Error('Guitar string must be between 0 and 5.');
    if (!Number.isInteger(fret) || fret < 0 || fret > 24) throw new Error('Guitar fret must be between 0 and 24.');
    return this.openStringTuning[stringIndex]! + fret;
  }
  /** Pluck only the selected chord's note on this string; muted strings stay silent. */
  pluckString(stringIndex: number, intensity = 0.7, timestamp = this.now()): number | undefined {
    if (!Number.isInteger(stringIndex) || stringIndex < 0 || stringIndex > 5) return undefined;
    const pitch = this.selectedChord.stringNotes[stringIndex] ?? undefined;
    if (pitch === undefined) return undefined;
    this.emitPluck(pitch, Math.min(1, Math.max(0.05, intensity)), timestamp, this.palmMuted ? 0.075 : 0.34, this.palmMuted ? 0.035 : 0.14);
    return pitch;
  }
  pluckFret(stringIndex: number, fret: number, intensity = 0.7, timestamp = this.now()): number {
    this.setFret(stringIndex, fret);
    const pitch = this.noteAt(stringIndex, fret);
    this.emitPluck(pitch, Math.min(1, Math.max(0.05, intensity)), timestamp, this.palmMuted ? 0.075 : 0.34, this.palmMuted ? 0.035 : 0.14);
    return pitch;
  }
  /** Start a sustained fretted note that can be changed with hammer-ons or pull-offs. */
  holdFrettedNote(stringIndex: number, fret: number, intensity = 0.7, timestamp = this.now()): number {
    this.validateStringAndFret(stringIndex, fret);
    this.releaseFrettedString(stringIndex, timestamp);
    const pitch = this.noteAt(stringIndex, fret);
    const noteId = 'guitar-legato-' + (++this.noteSequence);
    this.heldFrettedNotes.set(stringIndex, { noteId, fret, pitch });
    this.activeNotes.add(noteId);
    this.options.emit({ kind: 'note-on', sourceId: this.options.sourceId, noteId, pitch, velocity: Math.min(1, Math.max(0.05, intensity)), timestamp });
    this.setFret(stringIndex, fret);
    return pitch;
  }

  /** Change to a higher fret on the same sounding string without a new pluck. */
  hammerOn(stringIndex: number, fret: number, intensity = 0.62, timestamp = this.now()): number | undefined {
    const current = this.heldFrettedNotes.get(stringIndex);
    if (!current || fret <= current.fret) return undefined;
    return this.transitionFrettedNote(stringIndex, fret, intensity, timestamp);
  }

  /** Return to a lower fret on the same sounding string without a new pluck. */
  pullOff(stringIndex: number, fret: number, intensity = 0.56, timestamp = this.now()): number | undefined {
    const current = this.heldFrettedNotes.get(stringIndex);
    if (!current || fret >= current.fret) return undefined;
    return this.transitionFrettedNote(stringIndex, fret, intensity, timestamp);
  }

  /** Release a sustained legato note when the fretting hand leaves the string. */
  releaseFrettedString(stringIndex: number, timestamp = this.now()): void {
    const current = this.heldFrettedNotes.get(stringIndex);
    if (!current) return;
    this.options.emit({ kind: 'note-off', sourceId: this.options.sourceId, noteId: current.noteId, timestamp, releaseSeconds: this.palmMuted ? 0.035 : 0.14 });
    this.activeNotes.delete(current.noteId);
    this.heldFrettedNotes.delete(stringIndex);
  }

  private transitionFrettedNote(stringIndex: number, fret: number, intensity: number, timestamp: number): number {
    this.validateStringAndFret(stringIndex, fret);
    this.releaseFrettedString(stringIndex, timestamp);
    return this.holdFrettedNote(stringIndex, fret, intensity, timestamp);
  }

  private validateStringAndFret(stringIndex: number, fret: number): void {
    if (!Number.isInteger(stringIndex) || stringIndex < 0 || stringIndex > 5) throw new Error('Guitar string must be between 0 and 5.');
    if (!Number.isInteger(fret) || fret < 0 || fret > 24) throw new Error('Guitar fret must be between 0 and 24.');
  }

  /** Strum across the strings, emitting only chord-voiced, non-muted strings. */
  strum(chordToPlay = this.selectedChord, intensity = 0.75, timestamp = this.now(), direction: 'down' | 'up' = 'down'): number[] {
    const safe = Math.min(1, Math.max(0, intensity));
    const indexes = direction === 'down' ? [0, 1, 2, 3, 4, 5] : [5, 4, 3, 2, 1, 0];
    const active = indexes.map(index => ({ index, pitch: chordToPlay.stringNotes[index] })).filter((item): item is { index: number; pitch: number } => item.pitch !== null);
    const spread = 0.009 + (1 - safe) * 0.018;
    active.forEach((item, index) => this.emitPluck(item.pitch, Math.max(0.04, safe * (1 - index * 0.055)), timestamp + index * spread, this.palmMuted ? 0.075 : 0.24 + safe * 0.12, this.palmMuted ? 0.035 : 0.14));
    return active.map(item => item.pitch);
  }
  stopAll(timestamp = this.now()): void {
    for (const noteId of this.activeNotes) this.options.emit({ kind: 'note-off', sourceId: this.options.sourceId, noteId, timestamp });
    this.activeNotes.clear();
    this.heldFrettedNotes.clear();
  }
  private emitPluck(pitch: number, velocity: number, timestamp: number, duration: number, releaseSeconds: number): void {
    const noteId = 'guitar-string-' + (++this.noteSequence);
    this.activeNotes.add(noteId);
    this.options.emit({ kind: 'note-on', sourceId: this.options.sourceId, noteId, pitch, velocity, timestamp });
    this.options.emit({ kind: 'note-off', sourceId: this.options.sourceId, noteId, timestamp: timestamp + duration, releaseSeconds });
    this.activeNotes.delete(noteId);
  }
}
