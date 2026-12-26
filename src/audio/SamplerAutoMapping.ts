export interface NoteNamedSample {
  readonly assetId: string;
  readonly name: string;
}
export interface AutoMappedSampleZone {
  readonly rootNote: number;
  readonly lowNote: number;
  readonly highNote: number;
  readonly assetId: string;
  readonly lowVelocity: number;
  readonly highVelocity: number;
}
/** Reads a MIDI note from a filename token such as C3, F#4, or Bb2. */
export function parseMidiNoteFromSampleName(name: string): number | undefined {
  const match = name.match(/(?:^|[^A-Za-z0-9])([A-Ga-g])([#b]?)(-?\d{1,2})(?=$|[^A-Za-z0-9])/);
  if (!match) return undefined;
  const pitchClasses: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const letter = (match[1] ?? '').toUpperCase(), accidental = match[2] ?? '', octave = Number(match[3]);
  const pitch = (pitchClasses[letter] ?? 0) + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0);
  const midiNote = (octave + 1) * 12 + pitch;
  return Number.isInteger(midiNote) && midiNote >= 0 && midiNote <= 127 ? midiNote : undefined;
}
/** Reads an optional velocity layer label: vel32, velocity32, or v32. */
export function parseVelocityFromSampleName(name: string): number | undefined {
  const match = name.match(/(?:^|[_. -])(?:velocity|vel|v)(\d{1,3})(?=$|[_. -])/i);
  if (!match) return undefined;
  const velocity = Number(match[1]);
  return Number.isInteger(velocity) && velocity >= 1 && velocity <= 127 ? velocity : undefined;
}
/** Maps note-labelled samples across the keyboard and optional velocity layers. */
export function createAutoMappedSampleZones(samples: readonly NoteNamedSample[]): AutoMappedSampleZone[] {
  if (samples.length === 0) throw new Error('Choose at least one note-labelled sample.');
  const mapped = samples.map(sample => {
    const rootNote = parseMidiNoteFromSampleName(sample.name);
    if (rootNote === undefined) throw new Error('Could not find a MIDI note in "' + sample.name + '". Use names such as Piano_C3.wav or Piano_F#4.wav.');
    return { ...sample, rootNote, velocity: parseVelocityFromSampleName(sample.name) };
  });
  const roots = [...new Set(mapped.map(sample => sample.rootNote))].sort((a, b) => a - b);
  const zones: AutoMappedSampleZone[] = [];
  for (const rootNote of roots) {
    const layers = mapped.filter(sample => sample.rootNote === rootNote);
    if (layers.length > 1 && layers.some(layer => layer.velocity === undefined)) {
      throw new Error('Samples for MIDI note ' + rootNote + ' need velocity labels when more than one layer is present. Use names such as Piano_C3_vel32.wav.');
    }
    const sortedLayers = [...layers].sort((a, b) => (a.velocity ?? 1) - (b.velocity ?? 1));
    for (let index = 1; index < sortedLayers.length; index += 1) {
      if (sortedLayers[index]?.velocity === sortedLayers[index - 1]?.velocity) {
        throw new Error('More than one sample is labelled for MIDI note ' + rootNote + ' at velocity ' + sortedLayers[index]!.velocity + '.');
      }
    }
    const rootIndex = roots.indexOf(rootNote), previousRoot = roots[rootIndex - 1], nextRoot = roots[rootIndex + 1];
    const lowNote = previousRoot === undefined ? 0 : Math.floor((previousRoot + rootNote) / 2) + 1;
    const highNote = nextRoot === undefined ? 127 : Math.floor((rootNote + nextRoot) / 2);
    sortedLayers.forEach((sample, index) => {
      const previousVelocity = sortedLayers[index - 1]?.velocity, nextVelocity = sortedLayers[index + 1]?.velocity;
      const velocity = sample.velocity ?? 1;
      const lowVelocity = previousVelocity === undefined ? 1 : Math.floor((previousVelocity + velocity) / 2) + 1;
      const highVelocity = nextVelocity === undefined ? 127 : Math.floor((velocity + nextVelocity) / 2);
      zones.push({ rootNote, lowNote, highNote, assetId: sample.assetId, lowVelocity, highVelocity });
    });
  }
  return zones;
}
