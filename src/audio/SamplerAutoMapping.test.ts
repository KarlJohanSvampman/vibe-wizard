import { describe, expect, it } from 'vitest';
import { createAutoMappedSampleZones, parseMidiNoteFromSampleName } from './SamplerAutoMapping.js';

describe('parseMidiNoteFromSampleName', () => {
  it('parses natural notes and sharps in filenames', () => {
    expect(parseMidiNoteFromSampleName('Piano_C3.wav')).toBe(48);
    expect(parseMidiNoteFromSampleName('warm-pad_F#4_take.wav')).toBe(66);
  });

  it('parses flats and rejects names without a note token', () => {
    expect(parseMidiNoteFromSampleName('Bass_Bb2.ogg')).toBe(46);
    expect(parseMidiNoteFromSampleName('ambient-texture.wav')).toBeUndefined();
  });

  it('rejects MIDI notes outside the supported range', () => {
    expect(parseMidiNoteFromSampleName('sample_C-2.wav')).toBeUndefined();
    expect(parseMidiNoteFromSampleName('sample_A9.wav')).toBeUndefined();
  });
});

describe('createAutoMappedSampleZones', () => {
  it('sorts samples and assigns adjacent midpoint key ranges', () => {
    expect(createAutoMappedSampleZones([
      { assetId: 'high', name: 'Piano_C5.wav' },
      { assetId: 'low', name: 'Piano_C3.wav' },
      { assetId: 'mid', name: 'Piano_G3.wav' },
    ])).toEqual([
      { assetId: 'low', rootNote: 48, lowNote: 0, highNote: 51, lowVelocity: 1, highVelocity: 127 },
      { assetId: 'mid', rootNote: 55, lowNote: 52, highNote: 63, lowVelocity: 1, highVelocity: 127 },
      { assetId: 'high', rootNote: 72, lowNote: 64, highNote: 127, lowVelocity: 1, highVelocity: 127 },
    ]);
  });

  it('maps one sample across the full keyboard', () => {
    expect(createAutoMappedSampleZones([{ assetId: 'only', name: 'C4.wav' }])).toEqual([
      { assetId: 'only', rootNote: 60, lowNote: 0, highNote: 127, lowVelocity: 1, highVelocity: 127 },
    ]);
  });

  it('rejects duplicate roots and unlabelled files', () => {
    expect(() => createAutoMappedSampleZones([
      { assetId: 'a', name: 'Piano_C4.wav' },
      { assetId: 'b', name: 'Other_C4.wav' },
    ])).toThrow(/More than one sample/);
    expect(() => createAutoMappedSampleZones([{ assetId: 'a', name: 'texture.wav' }])).toThrow(/Could not find a MIDI note/);
  });
});
