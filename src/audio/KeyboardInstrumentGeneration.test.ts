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
  it('creates five mapped anchor samples covering the keyboard range', async () => {
    const store = new MemoryAudioAssetStore();
    const result = await generateKeyboardInstrument(fakeProvider(), store, { id: 'keys-1', name: 'Felt piano', prompt: 'Warm felt piano with soft attack' });
    expect(KEYBOARD_SAMPLE_ROOT_NOTES).toEqual([36, 48, 60, 72, 84]);
    expect(result.instrument.zones).toHaveLength(5);
    expect(result.instrument.zones[2]).toMatchObject({ rootNote: 60, lowNote: 54, highNote: 65, articulation: 'sustain' });
    expect(result.assets).toHaveLength(5);
    expect(await store.list()).toHaveLength(5);
  });
  it('cleans up saved samples if a later note fails', async () => {
    const store = new MemoryAudioAssetStore();
    await expect(generateKeyboardInstrument(fakeProvider(3), store, { id: 'keys-2', name: 'Piano', prompt: 'Grand piano' })).rejects.toThrow('generation failed');
    expect(await store.list()).toHaveLength(0);
  });
  it('names MIDI pitches correctly', () => { expect(midiNoteName(60)).toBe('C4'); });
});
