import { describe, expect, it, vi } from 'vitest';
import type { AudioGenerationProvider } from '../ai/AudioGenerationProvider.js';
import { MemoryAudioAssetStore } from './AudioAssetStore.js';
import { MemoryInstrumentLibrary } from './InstrumentLibrary.js';
import type { InstrumentPackage } from './InstrumentPackage.js';
import { createInstrumentTemplate } from './InstrumentTemplate.js';
import { regenerateInstrumentSample } from './InstrumentSampleRegeneration.js';

function packageFixture(): InstrumentPackage {
  return {
    schemaVersion: 1, id: 'keys-regenerate', name: 'Warm Keys', prompt: 'Warm electric piano',
    family: 'keyboard', controller: 'piano-keys', noteMin: 36, noteMax: 95,
    velocityLayers: 1, createdAt: new Date(0).toISOString(),
    zones: [
      { id: 'key-60-v1-sustain', assetId: 'old-c4', rootNote: 60, lowNote: 58, highNote: 63, lowVelocity: 1, highVelocity: 127, articulation: 'sustain' },
    ],
  };
}

function fakeProvider(fail = false): AudioGenerationProvider {
  return {
    id: 'test-provider',
    generateSample: vi.fn(async () => {
      if (fail) throw new Error('provider failed');
      return { jobId: 'new-job', providerId: 'test-provider', fileName: 'new.mp3', mimeType: 'audio/mpeg', data: new Uint8Array([4, 5, 6]).buffer };
    }),
  };
}

async function setup() {
  const assets = new MemoryAudioAssetStore();
  await assets.save({ id: 'old-c4', name: 'Old C4', mimeType: 'audio/wav', data: new ArrayBuffer(8), updatedAt: new Date(0).toISOString() });
  const library = new MemoryInstrumentLibrary(assets);
  const instrument = packageFixture();
  const template = createInstrumentTemplate(instrument);
  await library.save(instrument);
  return { assets, library, instrument, template };
}

describe('targeted instrument sample regeneration', () => {
  it('replaces only the selected zone and retains the previous audio asset', async () => {
    const { assets, library } = await setup();
    const provider = fakeProvider();
    const result = await regenerateInstrumentSample(provider, assets, library, 'keys-regenerate', 'key-60-v1-sustain');

    expect(provider.generateSample).toHaveBeenCalledTimes(1);
    expect(result.saved.instrument.zones).toHaveLength(1);
    expect(result.saved.instrument.zones[0]).toMatchObject({ id: 'key-60-v1-sustain', assetId: result.asset.id, rootNote: 60, lowNote: 58, highNote: 63 });
    expect(result.replacedAssetId).toBe('old-c4');
    expect(await assets.load('old-c4')).toBeDefined();
    expect(await assets.load(result.asset.id)).toBeDefined();
  });

  it('can fill a missing target while preserving all existing sample references', async () => {
    const { assets, library, instrument, template } = await setup();
    const missing = {
      id: 'key-66-v1-sustain', rootNote: 66, lowNote: 64, highNote: 69,
      lowVelocity: 1, highVelocity: 127, articulation: 'sustain' as const,
    };
    const expandedTemplate = { ...template, targets: [...template.targets, missing] };
    await library.save(instrument, [], [], expandedTemplate);

    const result = await regenerateInstrumentSample(fakeProvider(), assets, library, instrument.id, missing.id);
    expect(result.saved.instrument.zones).toHaveLength(2);
    expect(result.saved.instrument.zones.find(zone => zone.id === 'key-60-v1-sustain')?.assetId).toBe('old-c4');
    expect(result.saved.instrument.zones.find(zone => zone.id === missing.id)).toMatchObject({ rootNote: 66, lowNote: 64, highNote: 69, assetId: result.asset.id });
  });


  it('repairs one missing drum-pad sample and preserves the other velocity and round-robin zones', async () => {
    const assets = new MemoryAudioAssetStore();
    await assets.save({ id: 'kick-soft', name: 'Kick soft', mimeType: 'audio/wav', data: new ArrayBuffer(8), updatedAt: new Date(0).toISOString() });
    await assets.save({ id: 'missing-kick-take', name: 'Kick take 2', mimeType: 'audio/wav', data: new ArrayBuffer(8), updatedAt: new Date(0).toISOString() });
    await assets.save({ id: 'snare-hard', name: 'Snare hard', mimeType: 'audio/wav', data: new ArrayBuffer(8), updatedAt: new Date(0).toISOString() });
    const library = new MemoryInstrumentLibrary(assets);
    const instrument: InstrumentPackage = {
      schemaVersion: 1, id: 'drum-kit-repair', name: 'Vintage Kit', prompt: 'Warm vintage soul drum kit',
      family: 'drum-pad', controller: 'drum-pads', noteMin: 36, noteMax: 38,
      velocityLayers: 2, createdAt: new Date(0).toISOString(),
      zones: [
        { id: 'pad-kick-v1-42-1', assetId: 'kick-soft', rootNote: 36, lowNote: 36, highNote: 36, lowVelocity: 1, highVelocity: 42, articulation: 'one-shot', roundRobinGroup: 'drum-kick-v0' },
        { id: 'pad-kick-v1-42-2', assetId: 'missing-kick-take', rootNote: 36, lowNote: 36, highNote: 36, lowVelocity: 1, highVelocity: 42, articulation: 'one-shot', roundRobinGroup: 'drum-kick-v0' },
        { id: 'pad-snare-v85-127-1', assetId: 'snare-hard', rootNote: 38, lowNote: 38, highNote: 38, lowVelocity: 85, highVelocity: 127, articulation: 'one-shot', roundRobinGroup: 'drum-snare-v2' },
      ],
    };
    await library.save(instrument);
    await assets.delete('missing-kick-take');
    const provider = fakeProvider();
    const result = await regenerateInstrumentSample(provider, assets, library, instrument.id, 'pad-kick-v1-42-2');
    expect(provider.generateSample).toHaveBeenCalledTimes(1);
    const request = (provider.generateSample as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(request?.prompt).toContain('Punchy low kick drum');
    expect(request?.prompt).toContain('alternate one-shot take 2');
    expect(result.saved.instrument.zones).toHaveLength(3);
    expect(result.saved.instrument.zones.find(zone => zone.id === 'pad-kick-v1-42-2')).toMatchObject({
      assetId: result.asset.id, rootNote: 36, lowVelocity: 1, highVelocity: 42, roundRobinGroup: 'drum-kick-v0',
    });
    expect(result.saved.instrument.zones.find(zone => zone.id === 'pad-kick-v1-42-1')?.assetId).toBe('kick-soft');
    expect(result.saved.instrument.zones.find(zone => zone.id === 'pad-snare-v85-127-1')?.assetId).toBe('snare-hard');
  });


  it('can add a missing drum-pad target from the saved template', async () => {
    const assets = new MemoryAudioAssetStore();
    await assets.save({ id: 'existing-kick', name: 'Existing kick', mimeType: 'audio/wav', data: new ArrayBuffer(8), updatedAt: new Date(0).toISOString() });
    const library = new MemoryInstrumentLibrary(assets);
    const instrument: InstrumentPackage = {
      schemaVersion: 1, id: 'partial-drum-kit', name: 'Partial Kit', prompt: 'Dusty breakbeat kit',
      family: 'drum-pad', controller: 'drum-pads', noteMin: 36, noteMax: 38,
      velocityLayers: 1, createdAt: new Date(0).toISOString(),
      zones: [{ id: 'pad-kick-v1-127-1', assetId: 'existing-kick', rootNote: 36, lowNote: 36, highNote: 36, lowVelocity: 1, highVelocity: 127, articulation: 'one-shot', roundRobinGroup: 'drum-kick-v0' }],
    };
    const template = createInstrumentTemplate(instrument);
    await library.save(instrument, [], [], {
      ...template,
      targets: [...template.targets, {
        id: 'pad-snare-v1-42-1', rootNote: 38, lowNote: 38, highNote: 38,
        lowVelocity: 1, highVelocity: 42, articulation: 'one-shot', roundRobinGroup: 'drum-snare-v0',
      }],
    });
    const result = await regenerateInstrumentSample(fakeProvider(), assets, library, instrument.id, 'pad-snare-v1-42-1');
    expect(result.saved.instrument.zones).toHaveLength(2);
    expect(result.saved.instrument.zones.find(zone => zone.id === 'pad-snare-v1-42-1')).toMatchObject({
      assetId: result.asset.id, rootNote: 38, lowNote: 38, highNote: 38,
      lowVelocity: 1, highVelocity: 42, articulation: 'one-shot', roundRobinGroup: 'drum-snare-v0',
    });
  });

  it('leaves the saved instrument and assets untouched when generation fails', async () => {
    const { assets, library } = await setup();
    await expect(regenerateInstrumentSample(fakeProvider(true), assets, library, 'keys-regenerate', 'key-60-v1-sustain')).rejects.toThrow('provider failed');
    expect((await library.load('keys-regenerate'))?.instrument.zones[0]?.assetId).toBe('old-c4');
    expect((await assets.list()).map(asset => asset.id)).toEqual(['old-c4']);
  });

  it('rejects unknown targets before calling the provider', async () => {
    const { assets, library } = await setup();
    const provider = fakeProvider();
    await expect(regenerateInstrumentSample(provider, assets, library, 'keys-regenerate', 'not-a-target')).rejects.toThrow('target not found');
    expect(provider.generateSample).not.toHaveBeenCalled();
  });
});
