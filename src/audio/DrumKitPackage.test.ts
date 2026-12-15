import { describe, expect, it } from 'vitest';
import { MemoryAudioAssetStore } from './AudioAssetStore.js';
import { assembleDrumKitPackage } from './DrumKitPackage.js';
import { DEFAULT_DRUM_PADS } from './DrumKitPreset.js';

describe('assembleDrumKitPackage', () => {
  async function makeStore() {
    const store = new MemoryAudioAssetStore();
    const assets = DEFAULT_DRUM_PADS.map(pad => ({
      padId: pad.id,
      assetId: 'asset-' + pad.id,
    }));
    for (const item of assets) {
      await store.save({
        id: item.assetId,
        name: item.padId + '.wav',
        mimeType: 'audio/wav',
        data: new Uint8Array([0, 1, 2, 3]).buffer,
        updatedAt: new Date(0).toISOString(),
      });
    }
    return { store, assets };
  }

  it('creates velocity-layered one-shot zones while retaining legacy one-sample kits', async () => {
    const { store, assets } = await makeStore();
    const result = await assembleDrumKitPackage(store, {
      id: 'dusty-breaks-01',
      kitName: 'Dusty Breaks',
      stylePrompt: 'Warm dusty funk kit',
      assets,
      createdAt: new Date(0).toISOString(),
      generator: 'test-provider',
    });
    expect(result.instrument.family).toBe('drum-pad');
    expect(result.instrument.controller).toBe('drum-pads');
    expect(result.instrument.zones).toHaveLength(DEFAULT_DRUM_PADS.length * 6);
    expect(result.instrument.zones.find(zone => zone.rootNote === 36)?.rootNote).toBe(36);
    expect(result.instrument.zones.every(zone => zone.articulation === 'one-shot')).toBe(true);
    expect(new Set(result.instrument.zones.map(zone => zone.lowVelocity + '-' + zone.highVelocity)).size).toBe(3);
    expect(result.instrument.zones.every(zone => zone.roundRobinGroup?.startsWith('drum-'))).toBe(true);
    expect(result.assets).toHaveLength(DEFAULT_DRUM_PADS.length);
  });

  it('rejects missing assignments, unknown pads and missing assets', async () => {
    const { store, assets } = await makeStore();
    await expect(assembleDrumKitPackage(store, {
      id: 'kit', kitName: 'Kit', stylePrompt: 'Analog kit', assets: assets.slice(1),
    })).rejects.toThrow(/Missing generated audio/);
    await expect(assembleDrumKitPackage(store, {
      id: 'kit', kitName: 'Kit', stylePrompt: 'Analog kit',
      assets: [...assets, { padId: 'not-a-pad', assetId: 'extra' }],
    })).rejects.toThrow(/Unknown drum pad/);
    await expect(assembleDrumKitPackage(store, {
      id: 'kit', kitName: 'Kit', stylePrompt: 'Analog kit',
      assets: assets.map(item => item.padId === 'kick' ? { ...item, assetId: 'missing' } : item),
    })).rejects.toThrow(/Audio asset not found/);
  });

  it('rejects duplicate assignments and non-audio assets', async () => {
    const { store, assets } = await makeStore();
    await expect(assembleDrumKitPackage(store, {
      id: 'kit', kitName: 'Kit', stylePrompt: 'Analog kit',
      assets: [...assets, assets[0]!],
    })).rejects.toThrow(/Duplicate drum sample assignment/);
    await store.save({
      id: 'asset-kick', name: 'kick.bin', mimeType: 'application/octet-stream',
      data: new Uint8Array([1]).buffer, updatedAt: new Date(0).toISOString(),
    });
    await expect(assembleDrumKitPackage(store, {
      id: 'kit', kitName: 'Kit', stylePrompt: 'Analog kit', assets,
    })).rejects.toThrow(/not identified as audio/);
  });
});
