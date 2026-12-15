import { describe, expect, it } from 'vitest';
import { MemoryAudioAssetStore } from './AudioAssetStore.js';
import { generateKeyboardInstrument, KEYBOARD_SAMPLE_ROOT_NOTES, midiNoteName } from './KeyboardInstrumentGeneration.js';
import type { AudioGenerationProvider, AudioGenerationRequest } from '../ai/AudioGenerationProvider.js';

function fakeProvider(failAt?: number): AudioGenerationProvider {
  let calls = 0;
  return {
    id: 'fake-keyboard',
    async generateSample(request: AudioGenerationRequest) {
      calls += 1;
      if (calls === failAt) throw new Error('generation failed');
      return { jobId: 'job-' + calls, providerId: 'fake-keyboard', fileName: 'note.mp3', mimeType: 'audio/mpeg', data: new Uint8Array([1, 2, 3]).buffer };
    },
  } as unknown as AudioGenerationProvider;
}

describe('keyboard instrument generation', () => {
  it('creates attack and sustain samples for ten anchor pitches and three velocity layers', async () => {
    const store = new MemoryAudioAssetStore();
    const result = await generateKeyboardInstrument(fakeProvider(), store, { id: 'keys-1', name: 'Felt piano', prompt: 'Warm felt piano with soft attack' });
    expect(KEYBOARD_SAMPLE_ROOT_NOTES).toEqual([36, 42, 48, 54, 60, 66, 72, 78, 84, 90]);
    expect(result.instrument.zones).toHaveLength(90);
    expect(result.instrument.envelope).toEqual({ attackSeconds: 0.012, decaySeconds: 0.24, sustainLevel: 0.82, releaseSeconds: 0.65 });
    expect(result.instrument.zones.find(zone => zone.rootNote === 60 && zone.lowVelocity === 1 && zone.articulation === 'sustain')).toMatchObject({ rootNote: 60, lowNote: 58, highNote: 63, highVelocity: 42, articulation: 'sustain' });
    expect(result.instrument.zones.filter(zone => zone.rootNote === 60)).toHaveLength(9);
    const attacks = result.instrument.zones.filter(zone => zone.rootNote === 60 && zone.articulation === 'attack');
    expect(attacks).toHaveLength(6);
    expect(new Set(attacks.map(zone => zone.roundRobinGroup)).size).toBe(3);
    expect(attacks.filter(zone => zone.lowVelocity === 1).map(zone => zone.id)).toHaveLength(2);
    expect(result.instrument.zones.filter(zone => zone.rootNote === 60 && zone.articulation === 'sustain')).toHaveLength(3);
    expect(result.instrument.zones.find(zone => zone.rootNote === 60 && zone.lowVelocity === 85)?.highVelocity).toBe(127);
    expect(result.assets).toHaveLength(90);
    expect(await store.list()).toHaveLength(90);
  });
  it('accepts a custom envelope profile', async () => {
    const result = await generateKeyboardInstrument(fakeProvider(), new MemoryAudioAssetStore(), { id: 'keys-custom', name: 'Soft keys', prompt: 'Soft keys', envelope: { attackSeconds: 0.4, decaySeconds: 0.8, sustainLevel: 0.55, releaseSeconds: 1.2 } });
    expect(result.instrument.envelope).toEqual({ attackSeconds: 0.4, decaySeconds: 0.8, sustainLevel: 0.55, releaseSeconds: 1.2 });
  });
  it('cleans up saved samples if a later note fails', async () => {
    const store = new MemoryAudioAssetStore();
    await expect(generateKeyboardInstrument(fakeProvider(3), store, { id: 'keys-2', name: 'Piano', prompt: 'Grand piano' })).rejects.toThrow('generation failed');
    expect(await store.list()).toHaveLength(0);
  });
  it('names MIDI pitches correctly', () => { expect(midiNoteName(60)).toBe('C4'); });
});
