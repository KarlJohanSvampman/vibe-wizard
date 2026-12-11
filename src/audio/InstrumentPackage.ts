/**
 * Provider-neutral instrument package format.
 *
 * Generated audio is stored as ordinary AudioAssetStore assets. This manifest maps
 * MIDI notes/velocity ranges to those assets and describes the controller used to play it.
 */
export type InstrumentFamily = 'keyboard' | 'drum-pad' | 'fretted' | 'wind' | 'bowed-string';
export type ControllerLayout = 'piano-keys' | 'drum-pads' | 'guitar-fretboard' | 'wind-controller' | 'bowed-fretboard';
export type InstrumentArticulation = 'attack' | 'sustain' | 'one-shot' | 'pluck' | 'bow' | 'breath';

/** Shared amplitude envelope for sustained generated instruments. Times are seconds; sustain is a linear gain level. */
export interface InstrumentEnvelope {
  readonly attackSeconds: number;
  readonly decaySeconds: number;
  readonly sustainLevel: number;
  readonly releaseSeconds: number;
}

export const DEFAULT_INSTRUMENT_ENVELOPE: InstrumentEnvelope = {
  attackSeconds: 0.01,
  decaySeconds: 0.18,
  sustainLevel: 0.78,
  releaseSeconds: 0.22,
};

export interface InstrumentSampleZone {
  readonly id: string;
  readonly assetId: string;
  readonly rootNote: number;
  readonly lowNote: number;
  readonly highNote: number;
  readonly lowVelocity: number;
  readonly highVelocity: number;
  readonly articulation: InstrumentArticulation;
  readonly roundRobinGroup?: string;
  readonly loopStartSeconds?: number;
  readonly loopEndSeconds?: number;
}

export interface InstrumentPackage {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly family: InstrumentFamily;
  readonly controller: ControllerLayout;
  readonly noteMin: number;
  readonly noteMax: number;
  readonly velocityLayers: number;
  readonly zones: readonly InstrumentSampleZone[];
  /** Optional per-instrument ADSR; omitted packages retain engine family defaults. */
  readonly envelope?: InstrumentEnvelope;
  readonly createdAt: string;
  readonly generator?: string;
}

export interface InstrumentGenerationPlan {
  readonly family: InstrumentFamily;
  readonly controller: ControllerLayout;
  readonly noteMin: number;
  readonly noteMax: number;
  readonly velocityLayers: number;
  readonly articulations: readonly InstrumentArticulation[];
  readonly prompt: string;
}

const FAMILY_LAYOUTS: Readonly<Record<InstrumentFamily, ControllerLayout>> = {
  keyboard: 'piano-keys',
  'drum-pad': 'drum-pads',
  fretted: 'guitar-fretboard',
  wind: 'wind-controller',
  'bowed-string': 'bowed-fretboard',
};

export function defaultControllerForFamily(family: InstrumentFamily): ControllerLayout {
  return FAMILY_LAYOUTS[family];
}

/** Creates a validated, provider-independent work order; no provider call is made here. */
export function createInstrumentGenerationPlan(input: {
  family: InstrumentFamily;
  noteMin?: number;
  noteMax?: number;
  velocityLayers?: number;
  articulations?: readonly InstrumentArticulation[];
  prompt: string;
}): InstrumentGenerationPlan {
  const prompt = input.prompt.trim();
  if (!prompt || prompt.length > 2000) throw new Error('Instrument prompt must contain 1–2000 characters.');
  const noteMin = input.noteMin ?? (input.family === 'drum-pad' ? 36 : 36);
  const noteMax = input.noteMax ?? (input.family === 'drum-pad' ? 59 : 96);
  const velocityLayers = input.velocityLayers ?? (input.family === 'drum-pad' ? 1 : 3);
  if (!Number.isInteger(noteMin) || !Number.isInteger(noteMax) || noteMin < 0 || noteMax > 127 || noteMin > noteMax) {
    throw new Error('Instrument note range must be an ordered MIDI range from 0 to 127.');
  }
  if (!Number.isInteger(velocityLayers) || velocityLayers < 1 || velocityLayers > 8) {
    throw new Error('Velocity layers must be an integer from 1 to 8.');
  }
  const articulations: InstrumentArticulation[] = input.articulations?.length
    ? [...new Set(input.articulations)]
    : [input.family === 'drum-pad' ? 'one-shot' : input.family === 'fretted' ? 'pluck' : input.family === 'wind' ? 'breath' : input.family === 'bowed-string' ? 'bow' : 'sustain'];
  return {
    family: input.family,
    controller: defaultControllerForFamily(input.family),
    noteMin,
    noteMax,
    velocityLayers,
    articulations,
    prompt,
  };
}

export function validateInstrumentPackage(pkg: InstrumentPackage): string[] {
  const errors: string[] = [];
  if (pkg.schemaVersion !== 1) errors.push('Unsupported instrument package schema version.');
  if (!pkg.id.trim() || !pkg.name.trim()) errors.push('Instrument package requires an ID and name.');
  if (!Number.isInteger(pkg.noteMin) || !Number.isInteger(pkg.noteMax) || pkg.noteMin < 0 || pkg.noteMax > 127 || pkg.noteMin > pkg.noteMax) {
    errors.push('Instrument package has an invalid MIDI note range.');
  }
  if (!Number.isInteger(pkg.velocityLayers) || pkg.velocityLayers < 1 || pkg.velocityLayers > 8) errors.push('Instrument package has an invalid velocity layer count.');
  if (!pkg.zones.length) errors.push('Instrument package must contain at least one sample zone.');
  if (pkg.envelope) {
    const { attackSeconds, decaySeconds, sustainLevel, releaseSeconds } = pkg.envelope;
    if (!Number.isFinite(attackSeconds) || attackSeconds < 0.001 || attackSeconds > 5 ||
        !Number.isFinite(decaySeconds) || decaySeconds < 0.001 || decaySeconds > 5 ||
        !Number.isFinite(sustainLevel) || sustainLevel < 0 || sustainLevel > 1 ||
        !Number.isFinite(releaseSeconds) || releaseSeconds < 0.01 || releaseSeconds > 8) {
      errors.push('Instrument package has an invalid ADSR envelope.');
    }
  }
  const ids = new Set<string>();
  for (const zone of pkg.zones) {
    if (!zone.id || ids.has(zone.id)) errors.push('Sample zone IDs must be non-empty and unique.');
    ids.add(zone.id);
    if (!zone.assetId.trim()) errors.push('Every sample zone must reference an audio asset.');
    if (zone.rootNote < 0 || zone.rootNote > 127 || zone.lowNote < pkg.noteMin || zone.highNote > pkg.noteMax || zone.lowNote > zone.rootNote || zone.rootNote > zone.highNote) {
      errors.push('Sample zone has an invalid MIDI note/root range: ' + zone.id);
    }
    if (zone.lowVelocity < 1 || zone.highVelocity > 127 || zone.lowVelocity > zone.highVelocity) {
      errors.push('Sample zone has an invalid velocity range: ' + zone.id);
    }
    if ((zone.loopStartSeconds === undefined) !== (zone.loopEndSeconds === undefined)) errors.push('Loop start and end must be provided together: ' + zone.id);
    if (zone.loopStartSeconds !== undefined && (zone.loopStartSeconds < 0 || zone.loopEndSeconds! <= zone.loopStartSeconds)) {
      errors.push('Sample zone loop points are invalid: ' + zone.id);
    }
  }
  return errors;
}

/** Resolves the best matching zone. Undefined means the package has no coverage for that note/velocity. */
export function resolveInstrumentZone(
  pkg: InstrumentPackage,
  note: number,
  velocity: number,
  articulation?: InstrumentArticulation,
): InstrumentSampleZone | undefined {
  if (!Number.isFinite(note) || !Number.isFinite(velocity)) return undefined;
  const matching = pkg.zones.filter(zone =>
    note >= zone.lowNote && note <= zone.highNote &&
    velocity >= zone.lowVelocity && velocity <= zone.highVelocity &&
    (articulation === undefined || zone.articulation === articulation)
  );
  // When callers do not request a specific articulation, return the sustained
  // zone as the conventional primary mapping rather than its attack layer.
  return matching.find(zone => zone.articulation === 'sustain') ?? matching[0];
}
