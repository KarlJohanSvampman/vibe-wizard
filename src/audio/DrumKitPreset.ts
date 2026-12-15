import type { InstrumentArticulation } from './InstrumentPackage.js';

export interface DrumPadDefinition {
  readonly id: string;
  readonly label: string;
  readonly midiNote: number;
  readonly role: 'kick' | 'snare' | 'clap' | 'closed-hat' | 'open-hat' | 'pedal-hat' | 'tom' | 'cymbal' | 'percussion';
  readonly promptHint: string;
  readonly articulation: InstrumentArticulation;
}

/** GM-compatible starter layout. Pads can be renamed/reassigned by the user later. */
export const DEFAULT_DRUM_PADS: readonly DrumPadDefinition[] = [
  { id: 'kick', label: 'Kick', midiNote: 36, role: 'kick', promptHint: 'Punchy low kick drum, tight sub and clear transient', articulation: 'one-shot' },
  { id: 'side-stick', label: 'Side Stick', midiNote: 37, role: 'snare', promptHint: 'Dry woody side-stick rim click', articulation: 'one-shot' },
  { id: 'snare', label: 'Snare', midiNote: 38, role: 'snare', promptHint: 'Main snare drum, balanced body and crisp snap', articulation: 'one-shot' },
  { id: 'hand-clap', label: 'Hand Clap', midiNote: 39, role: 'clap', promptHint: 'Layered hand clap with short room ambience', articulation: 'one-shot' },
  { id: 'snare-2', label: 'Snare 2', midiNote: 40, role: 'snare', promptHint: 'Alternate snare drum variation', articulation: 'one-shot' },
  { id: 'low-tom', label: 'Low Tom', midiNote: 43, role: 'tom', promptHint: 'Deep low tom with controlled resonance', articulation: 'one-shot' },
  { id: 'closed-hat', label: 'Closed Hat', midiNote: 42, role: 'closed-hat', promptHint: 'Short tight closed hi-hat', articulation: 'one-shot' },
  { id: 'pedal-hat', label: 'Pedal Hat', midiNote: 44, role: 'pedal-hat', promptHint: 'Foot pedal hi-hat chick', articulation: 'one-shot' },
  { id: 'open-hat', label: 'Open Hat', midiNote: 46, role: 'open-hat', promptHint: 'Open hi-hat with natural metallic decay', articulation: 'one-shot' },
  { id: 'mid-tom', label: 'Mid Tom', midiNote: 47, role: 'tom', promptHint: 'Medium tom with clear pitch and resonance', articulation: 'one-shot' },
  { id: 'high-tom', label: 'High Tom', midiNote: 50, role: 'tom', promptHint: 'High tom with short punchy decay', articulation: 'one-shot' },
  { id: 'crash', label: 'Crash', midiNote: 49, role: 'cymbal', promptHint: 'Crash cymbal with full bright wash', articulation: 'one-shot' },
  { id: 'ride', label: 'Ride', midiNote: 51, role: 'cymbal', promptHint: 'Ride cymbal ping with controlled sustain', articulation: 'one-shot' },
  { id: 'tambourine', label: 'Tambourine', midiNote: 54, role: 'percussion', promptHint: 'Tambourine hit with crisp jingles', articulation: 'one-shot' },
  { id: 'cowbell', label: 'Cowbell', midiNote: 56, role: 'percussion', promptHint: 'Bright pitched cowbell hit', articulation: 'one-shot' },
  { id: 'ride-bell', label: 'Ride Bell', midiNote: 53, role: 'cymbal', promptHint: 'Defined ride bell strike', articulation: 'one-shot' },
];

export interface DrumKitGenerationPlan {
  readonly kitName: string;
  readonly stylePrompt: string;
  readonly pads: readonly {
    readonly padId: string;
    readonly label: string;
    readonly midiNote: number;
    readonly prompt: string;
    readonly lowVelocity: number;
    readonly highVelocity: number;
    readonly roundRobinGroup: string;
    readonly take: number;
  }[];
}

/** Expands one kit prompt into one independent one-shot generation brief per pad. */
export function createDrumKitGenerationPlan(
  kitName: string,
  stylePrompt: string,
  pads: readonly DrumPadDefinition[] = DEFAULT_DRUM_PADS,
  velocityLayers = 3,
  roundRobinTakes = 2,
): DrumKitGenerationPlan {
  const name = kitName.trim();
  const style = stylePrompt.trim();
  if (!name || name.length > 100) throw new Error('Kit name must contain 1–100 characters.');
  if (!style || style.length > 1000) throw new Error('Drum sound prompt must contain 1–1000 characters.');
  if (!pads.length || pads.length > 64) throw new Error('A drum kit must contain between 1 and 64 pads.');
  if (!Number.isInteger(velocityLayers) || velocityLayers < 1 || velocityLayers > 4) throw new Error('Drum velocity layers must be between 1 and 4.');
  if (!Number.isInteger(roundRobinTakes) || roundRobinTakes < 1 || roundRobinTakes > 4) throw new Error('Drum round-robin takes must be between 1 and 4.');
  const ids = new Set<string>();
  const notes = new Set<number>();
  const planned = pads.flatMap(pad => {
    if (!pad.id.trim() || ids.has(pad.id)) throw new Error('Drum pad IDs must be unique and non-empty.');
    if (!Number.isInteger(pad.midiNote) || pad.midiNote < 0 || pad.midiNote > 127 || notes.has(pad.midiNote)) {
      throw new Error('Drum pad MIDI notes must be unique integers from 0 to 127.');
    }
    ids.add(pad.id);
    notes.add(pad.midiNote);
    return Array.from({ length: velocityLayers * roundRobinTakes }, (_, index) => {
      const layer = Math.floor(index / roundRobinTakes);
      const take = index % roundRobinTakes;
      const lowVelocity = Math.floor(layer * 127 / velocityLayers) + 1;
      const highVelocity = Math.floor((layer + 1) * 127 / velocityLayers);
      const dynamics = layer === 0 ? 'soft low-velocity performance' : layer === velocityLayers - 1 ? 'hard high-velocity performance' : 'medium-velocity performance';
      const roundRobinGroup = 'drum-' + pad.id + '-v' + layer;
      return { padId: pad.id, label: pad.label, midiNote: pad.midiNote, lowVelocity, highVelocity, roundRobinGroup, take: take + 1,
        prompt: style + ', ' + pad.promptHint + ', ' + dynamics + ', alternate take ' + (take + 1) + '. Create a single isolated one-shot hit, no beat, no loop, no other instruments.' };
    });
  });
  return { kitName: name, stylePrompt: style, pads: planned };
}
