export interface NoteNamedSample {
  readonly assetId: string;
  readonly name: string;
}

export interface AutoMappedSampleZone {
  readonly rootNote: number;
  readonly lowNote: number;
  readonly highNote: number;
  readonly assetId: string;
  readonly lowVelocity: 1;
  readonly highVelocity: 127;
}

/** Reads a MIDI note from a filename token such as C3, F#4, or Bb2. */
export function parseMidiNoteFromSampleName(name: string): number | undefined {
  const match = name.match(/(?:^|[^A-Za-z0-9])([A-Ga-g])([#b]?)(-?\\d{1,2})(?=$|[^A-Za-z0-9])/);
  if (!match) return undefined;
  const pitchClasses: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const letter = (match[1] ?? '').toUpperCase();
  const accidental = match[2] ?? '';
  const octave = Number(match[3]);
  const pitch = (pitchClasses[letter] ?? 0) + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0);
  const midiNote = (octave + 1) * 12 + pitch;
  return Number.isInteger(midiNote) && midiNote >= 0 && midiNote <= 127 ? midiNote : undefined;
}

/** Maps note-labelled samples across the keyboard using midpoint boundaries between adjacent roots. */
export function createAutoMappedSampleZones(samples: readonly NoteNamedSample[]): AutoMappedSampleZone[] {
  if (samples.length === 0) throw new Error('Choose at least one note-labelled sample.');
  const mapped = samples.map(sample => {
    const rootNote = parseMidiNoteFromSampleName(sample.name);
    if (rootNote === undefined) throw new Error('Could not find a MIDI note in "' + sample.name + '". Use names such as Piano_C3.wav or Piano_F#4.wav.');
    return { ...sample, rootNote };
  }).sort((a, b) => a.rootNote - b.rootNote);
  for (let index = 1; index < mapped.length; index += 1) {
    if (mapped[index]?.rootNote === mapped[index - 1]?.rootNote) {
      throw new Error('More than one sample is labelled for MIDI note ' + mapped[index]!.rootNote + '. Rename duplicates or create a round-robin layer manually.');
    }
  }
  return mapped.map((sample, index) => {
    const previous = mapped[index - 1];
    const next = mapped[index + 1];
    const lowNote = previous ? Math.floor((previous.rootNote + sample.rootNote) / 2) + 1 : 0;
    const highNote = next ? Math.floor((sample.rootNote + next.rootNote) / 2) : 127;
    return {
      rootNote: sample.rootNote,
      lowNote,
      highNote,
      assetId: sample.assetId,
      lowVelocity: 1 as const,
      highVelocity: 127 as const,
    };
  });
}
