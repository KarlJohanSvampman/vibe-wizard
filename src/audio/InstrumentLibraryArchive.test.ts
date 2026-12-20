import { describe, expect, it } from 'vitest';
import { MemoryAudioAssetStore } from './AudioAssetStore.js';
import { MemoryInstrumentLibrary } from './InstrumentLibrary.js';
import { exportInstrumentArchive, importInstrumentArchive } from './InstrumentLibraryArchive.js';
import type { InstrumentPackage } from './InstrumentPackage.js';

function fixture(): InstrumentPackage {
  return {
    schemaVersion: 1, id: 'piano-1', name: 'Warm Piano', prompt: 'warm felt piano',
    family: 'keyboard', controller: 'piano-keys', noteMin: 36, noteMax: 95,
    velocityLayers: 1, createdAt: '2026-01-01T00:00:00.000Z',
    zones: [{ id: 'zone-c4', assetId: 'asset-c4', rootNote: 60, lowNote: 36, highNote: 95,
      lowVelocity: 1, highVelocity: 127, articulation: 'sustain' }],
  };
}

describe('InstrumentLibraryArchive', () => {
  it('exports and imports all referenced audio while assigning fresh IDs', async () => {
    const assets = new MemoryAudioAssetStore();
    const library = new MemoryInstrumentLibrary(assets);
    await assets.save({ id: 'asset-c4', name: 'C4', mimeType: 'audio/wav',
      data: new Uint8Array([0, 1, 2, 255]).buffer, updatedAt: '2026-01-01T00:00:00.000Z' });
    const saved = await library.save(fixture(), ['piano'], ['keys']);
    const archive = await exportInstrumentArchive(saved, assets);

    const destinationAssets = new MemoryAudioAssetStore();
    const destinationLibrary = new MemoryInstrumentLibrary(destinationAssets);
    const imported = await importInstrumentArchive(archive, destinationAssets, destinationLibrary);

    expect(imported.importedAssetCount).toBe(1);
    expect(imported.saved.instrument.id).not.toBe(saved.instrument.id);
    expect(imported.saved.instrument.zones[0]!.assetId).not.toBe('asset-c4');
    const restored = await destinationAssets.load(imported.saved.instrument.zones[0]!.assetId);
    expect(restored && [...new Uint8Array(restored.data)]).toEqual([0, 1, 2, 255]);
    expect(imported.saved.tags).toEqual(['piano']);
    expect(imported.saved.collections).toEqual(['keys']);
  });

  it('refuses to export an instrument with a missing sample', async () => {
    const assets = new MemoryAudioAssetStore();
    const saved = {
      librarySchemaVersion: 1 as const,
      instrument: fixture(),
      savedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      tags: [],
      collections: [],
    };
    await expect(exportInstrumentArchive(saved, assets)).rejects.toThrow('missing audio asset');
  });

  it('rejects malformed or mismatched archives without writing assets', async () => {
    const sourceAssets = new MemoryAudioAssetStore();
    const sourceLibrary = new MemoryInstrumentLibrary(sourceAssets);
    await sourceAssets.save({ id: 'asset-c4', name: 'C4', mimeType: 'audio/wav',
      data: new Uint8Array([1, 2, 3]).buffer, updatedAt: '2026-01-01T00:00:00.000Z' });
    const archive = await exportInstrumentArchive(await sourceLibrary.save(fixture()), sourceAssets);
    const destinationAssets = new MemoryAudioAssetStore();
    const destinationLibrary = new MemoryInstrumentLibrary(destinationAssets);
    await expect(importInstrumentArchive('{bad json', destinationAssets, destinationLibrary)).rejects.toThrow('valid JSON');
    const mismatched = JSON.parse(archive) as { saved: { instrument: InstrumentPackage } };
    mismatched.saved.instrument = { ...mismatched.saved.instrument, zones: [{ ...mismatched.saved.instrument.zones[0]!, assetId: 'not-in-archive' }] };
    await expect(importInstrumentArchive(JSON.stringify(mismatched), destinationAssets, destinationLibrary)).rejects.toThrow('do not match');
    expect(await destinationAssets.list()).toHaveLength(0);
  });

  it('rolls back newly stored audio if library persistence fails', async () => {
    const sourceAssets = new MemoryAudioAssetStore();
    const sourceLibrary = new MemoryInstrumentLibrary(sourceAssets);
    await sourceAssets.save({ id: 'asset-c4', name: 'C4', mimeType: 'audio/wav',
      data: new Uint8Array([1, 2, 3]).buffer, updatedAt: '2026-01-01T00:00:00.000Z' });
    const archive = await exportInstrumentArchive(await sourceLibrary.save(fixture()), sourceAssets);
    const destinationAssets = new MemoryAudioAssetStore();
    const failingLibrary = { save: async () => { throw new Error('disk full'); } } as unknown as MemoryInstrumentLibrary;
    await expect(importInstrumentArchive(archive, destinationAssets, failingLibrary)).rejects.toThrow('disk full');
    expect(await destinationAssets.list()).toHaveLength(0);
  });
});
