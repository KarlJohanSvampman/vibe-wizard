import { describe, expect, it } from 'vitest';
import { createDrumKitGenerationPlan, DEFAULT_DRUM_PADS } from './DrumKitPreset.js';

describe('drum kit generation plan', () => {
  it('creates a separate one-shot prompt for each default GM-style pad', () => {
    const plan = createDrumKitGenerationPlan('Dusty Breaks', 'Warm dusty 1970s funk kit');
    expect(plan.pads).toHaveLength(DEFAULT_DRUM_PADS.length * 3 * 2);
    expect(plan.pads.find(pad => pad.padId === 'kick')?.midiNote).toBe(36);
    expect(plan.pads.find(pad => pad.padId === 'closed-hat')?.prompt).toContain('single isolated one-shot');
    expect(new Set(plan.pads.map(pad => pad.midiNote)).size).toBe(DEFAULT_DRUM_PADS.length);
  });

  it('rejects empty prompts and duplicate MIDI notes', () => {
    expect(() => createDrumKitGenerationPlan('Kit', ' ')).toThrow();
    expect(() => createDrumKitGenerationPlan('Kit', 'Analog', [
      DEFAULT_DRUM_PADS[0]!,
      { ...DEFAULT_DRUM_PADS[1]!, midiNote: DEFAULT_DRUM_PADS[0]!.midiNote },
    ])).toThrow(/MIDI notes/);
  });
});
