import { describe, expect, it } from 'vitest';
import {
  createInstrumentGenerationPlan,
  defaultControllerForFamily,
  resolveInstrumentZone,
  validateInstrumentPackage,
  type InstrumentPackage,
} from './InstrumentPackage.js';

describe('instrument package foundation', () => {
  it('maps each instrument family to its intended controller', () => {
    expect(defaultControllerForFamily('keyboard')).toBe('piano-keys');
    expect(defaultControllerForFamily('drum-pad')).toBe('drum-pads');
    expect(defaultControllerForFamily('fretted')).toBe('guitar-fretboard');
    expect(defaultControllerForFamily('wind')).toBe('wind-controller');
    expect(defaultControllerForFamily('bowed-string')).toBe('bowed-fretboard');
  });

  it('creates a three-layer keyboard plan by default', () => {
    const plan = createInstrumentGenerationPlan({ family: 'keyboard', prompt: 'Warm vintage electric piano' });
    expect(plan.velocityLayers).toBe(3);
    expect(plan.articulations).toEqual(['sustain']);
    expect(plan.controller).toBe('piano-keys');
  });

  it('creates a one-shot drum-pad plan', () => {
    const plan = createInstrumentGenerationPlan({ family: 'drum-pad', prompt: 'Punchy 90s hip hop kit' });
    expect(plan.velocityLayers).toBe(1);
    expect(plan.articulations).toEqual(['one-shot']);
    expect(plan.controller).toBe('drum-pads');
  });

  it('rejects invalid MIDI ranges and blank prompts', () => {
    expect(() => createInstrumentGenerationPlan({ family: 'keyboard', prompt: '  ' })).toThrow();
    expect(() => createInstrumentGenerationPlan({ family: 'keyboard', prompt: 'Piano', noteMin: 90, noteMax: 20 })).toThrow();
  });

  it('validates a package and resolves note/velocity/articulation zones', () => {
    const pkg: InstrumentPackage = {
      schemaVersion: 1, id: 'upright-01', name: 'Warm upright', prompt: 'Warm upright piano',
      family: 'keyboard', controller: 'piano-keys', noteMin: 48, noteMax: 72,
      velocityLayers: 2, createdAt: new Date(0).toISOString(),
      envelope: { attackSeconds: 0.04, decaySeconds: 0.3, sustainLevel: 0.62, releaseSeconds: 0.8 },
      zones: [
        { id: 'soft-c4', assetId: 'asset-soft', rootNote: 60, lowNote: 48, highNote: 72, lowVelocity: 1, highVelocity: 63, articulation: 'sustain' },
        { id: 'hard-c4', assetId: 'asset-hard', rootNote: 60, lowNote: 48, highNote: 72, lowVelocity: 64, highVelocity: 127, articulation: 'sustain' },
      ],
    };
    expect(validateInstrumentPackage(pkg)).toEqual([]);
    expect(validateInstrumentPackage({ ...pkg, envelope: { attackSeconds: 9, decaySeconds: 0.3, sustainLevel: 0.62, releaseSeconds: 0.8 } })).toContain('Instrument package has an invalid ADSR envelope.');
    expect(resolveInstrumentZone(pkg, 60, 40)?.assetId).toBe('asset-soft');
    expect(resolveInstrumentZone(pkg, 60, 100)?.assetId).toBe('asset-hard');
    expect(resolveInstrumentZone(pkg, 60, 100, 'pluck')).toBeUndefined();
  });

  it('reports duplicate zone IDs and missing assets', () => {
    const pkg: InstrumentPackage = {
      schemaVersion: 1, id: 'kit', name: 'Kit', prompt: 'Kit', family: 'drum-pad',
      controller: 'drum-pads', noteMin: 36, noteMax: 36, velocityLayers: 1,
      createdAt: new Date(0).toISOString(),
      zones: [
        { id: 'kick', assetId: '', rootNote: 36, lowNote: 36, highNote: 36, lowVelocity: 1, highVelocity: 127, articulation: 'one-shot' },
        { id: 'kick', assetId: 'snare', rootNote: 36, lowNote: 36, highNote: 36, lowVelocity: 1, highVelocity: 127, articulation: 'one-shot' },
      ],
    };
    expect(validateInstrumentPackage(pkg).join(' ')).toContain('unique');
    expect(validateInstrumentPackage(pkg).join(' ')).toContain('audio asset');
  });
});
