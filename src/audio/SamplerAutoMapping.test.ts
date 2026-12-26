import { describe, expect, it } from 'vitest';
import { createAutoMappedSampleZones, parseMidiNoteFromSampleName, parseVelocityFromSampleName } from './SamplerAutoMapping.js';
describe('parseMidiNoteFromSampleName', () => {
  it('parses natural notes and sharps', () => { expect(parseMidiNoteFromSampleName('Piano_C3.wav')).toBe(48); expect(parseMidiNoteFromSampleName('warm-pad_F#4_take.wav')).toBe(66); });
  it('parses flats and rejects missing note tokens', () => { expect(parseMidiNoteFromSampleName('Bass_Bb2.ogg')).toBe(46); expect(parseMidiNoteFromSampleName('ambient-texture.wav')).toBeUndefined(); });
  it('rejects notes outside MIDI range', () => { expect(parseMidiNoteFromSampleName('sample_C-2.wav')).toBeUndefined(); expect(parseMidiNoteFromSampleName('sample_A9.wav')).toBeUndefined(); });
});
describe('parseVelocityFromSampleName', () => {
  it('parses explicit velocity labels', () => { expect(parseVelocityFromSampleName('Piano_C3_vel32.wav')).toBe(32); expect(parseVelocityFromSampleName('Piano_C3_velocity96.wav')).toBe(96); expect(parseVelocityFromSampleName('Piano_C3_v127.wav')).toBe(127); });
  it('rejects missing and out-of-range velocity labels', () => { expect(parseVelocityFromSampleName('Piano_C3.wav')).toBeUndefined(); expect(parseVelocityFromSampleName('Piano_C3_vel0.wav')).toBeUndefined(); expect(parseVelocityFromSampleName('Piano_C3_vel128.wav')).toBeUndefined(); });
});
describe('createAutoMappedSampleZones', () => {
  it('sorts samples and assigns adjacent midpoint key ranges', () => {
    expect(createAutoMappedSampleZones([{ assetId:'high',name:'Piano_C5.wav' },{ assetId:'low',name:'Piano_C3.wav' },{ assetId:'mid',name:'Piano_G3.wav' }])).toEqual([
      { assetId:'low',rootNote:48,lowNote:0,highNote:51,lowVelocity:1,highVelocity:127 },
      { assetId:'mid',rootNote:55,lowNote:52,highNote:63,lowVelocity:1,highVelocity:127 },
      { assetId:'high',rootNote:72,lowNote:64,highNote:127,lowVelocity:1,highVelocity:127 },
    ]);
  });
  it('maps one sample across the full keyboard', () => { expect(createAutoMappedSampleZones([{assetId:'only',name:'C4.wav'}])).toEqual([{assetId:'only',rootNote:60,lowNote:0,highNote:127,lowVelocity:1,highVelocity:127}]); });
  it('creates non-overlapping velocity layers for each root', () => {
    expect(createAutoMappedSampleZones([{assetId:'soft',name:'Piano_C3_vel24.wav'},{assetId:'hard',name:'Piano_C3_vel100.wav'},{assetId:'next',name:'Piano_G3.wav'}])).toEqual([
      {assetId:'soft',rootNote:48,lowNote:0,highNote:51,lowVelocity:1,highVelocity:62},
      {assetId:'hard',rootNote:48,lowNote:0,highNote:51,lowVelocity:63,highVelocity:127},
      {assetId:'next',rootNote:55,lowNote:52,highNote:127,lowVelocity:1,highVelocity:127},
    ]);
  });
  it('rejects ambiguous repeated roots and duplicate velocity labels', () => {
    expect(() => createAutoMappedSampleZones([{assetId:'a',name:'Piano_C4.wav'},{assetId:'b',name:'Other_C4.wav'}])).toThrow(/need velocity labels/);
    expect(() => createAutoMappedSampleZones([{assetId:'a',name:'Piano_C4_vel64.wav'},{assetId:'b',name:'Other_C4_vel64.wav'}])).toThrow(/at velocity 64/);
  });
  it('rejects unlabelled files', () => { expect(() => createAutoMappedSampleZones([{assetId:'a',name:'texture.wav'}])).toThrow(/Could not find a MIDI note/); });
});
