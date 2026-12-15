import { describe, expect, it, vi } from 'vitest';
import type { AudioGenerationProvider, GeneratedAudioSample } from '../ai/AudioGenerationProvider.js';
import { MemoryAudioAssetStore } from './AudioAssetStore.js';
import { generateDrumKit } from './DrumKitGeneration.js';
import { DEFAULT_DRUM_PADS } from './DrumKitPreset.js';

function fakeProvider(failOnPrompt?: string): AudioGenerationProvider {
  return {
    id: 'fake-sfx',
    generateSample: vi.fn(async request => {
      if (failOnPrompt && request.prompt.includes(failOnPrompt)) throw new Error('provider failed');
      return {
        jobId: 'job-' + request.prompt.slice(0, 8),
        providerId: 'fake-sfx',
        fileName: 'hit.mp3',
        mimeType: 'audio/mpeg',
        data: new Uint8Array([1, 2, 3]).buffer,
      } satisfies GeneratedAudioSample;
    }),
  };
}

describe('generateDrumKit', () => {
  const pads = DEFAULT_DRUM_PADS.slice(0, 3);

  it('generates three velocity layers and two round-robin takes per pad', async () => {
    const provider = fakeProvider();
    const store = new MemoryAudioAssetStore();
    const progress: string[] = [];
    const result = await generateDrumKit(provider, store, {
      id: 'kit-01',
      kitName: 'Dusty Breaks',
      stylePrompt: 'Warm vintage funk',
      pads,
      concurrency: 2,
    }, event => progress.push(event.phase));

    expect(provider.generateSample).toHaveBeenCalledTimes(18);
    expect(result.instrument.zones).toHaveLength(18);
    expect(result.instrument.zones.map(zone => zone.rootNote)).toEqual(pads.flatMap(pad => Array(6).fill(pad.midiNote)));
    expect(new Set(result.instrument.zones.map(zone => zone.lowVelocity + '-' + zone.highVelocity)).size).toBe(3);
    expect(new Set(result.instrument.zones.map(zone => zone.roundRobinGroup)).size).toBe(9);
    expect(result.generatedAssets).toHaveLength(18);
    expect((await store.list())).toHaveLength(18);
    expect(result.generatedAssets[0]?.origin?.kind).toBe('ai-generated');
    expect(progress).toContain('assembling');
  });

  it('cleans up saved assets when a later provider request fails', async () => {
    const provider = fakeProvider('Main snare');
    const store = new MemoryAudioAssetStore();
    await expect(generateDrumKit(provider, store, {
      id: 'kit-fail', kitName: 'Broken Kit', stylePrompt: 'Analog',
      pads, concurrency: 1,
    })).rejects.toThrow('provider failed');
    expect(await store.list()).toHaveLength(0);
  });

  it('rejects invalid concurrency before calling the provider', async () => {
    const provider = fakeProvider();
    await expect(generateDrumKit(provider, new MemoryAudioAssetStore(), {
      id: 'kit', kitName: 'Kit', stylePrompt: 'Analog', pads, concurrency: 5,
    })).rejects.toThrow(/concurrency/);
    expect(provider.generateSample).not.toHaveBeenCalled();
  });
});
