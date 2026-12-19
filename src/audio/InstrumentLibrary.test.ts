import { describe, expect, it } from 'vitest';
import { MemoryAudioAssetStore } from './AudioAssetStore.js';
import { MemoryInstrumentLibrary } from './InstrumentLibrary.js';
import type { InstrumentPackage } from './InstrumentPackage.js';

function packageFixture(): InstrumentPackage {
  return {
    schemaVersion: 1,
    id: 'guitar-clean-01',
    name: 'Clean electric guitar',
    prompt: 'Clean single-coil electric guitar, warm studio tone',
    family: 'fretted',
    controller: 'guitar-fretboard',
    noteMin: 35,
    noteMax: 64,
    velocityLayers: 1,
    createdAt: new Date(0).toISOString(),
    zones: [{
      id: 'low-e',
      assetId: 'sample-low-e',
      rootNote: 40,
      lowNote: 35,
      highNote: 59,
      lowVelocity: 1,
      highVelocity: 127,
      articulation: 'pluck',
    }],
  };
}

describe('instrument library', () => {
  it('saves reusable manifests, finds exact prompts, and reloads by family', async () => {
    const assets = new MemoryAudioAssetStore();
    await assets.save({
      id: 'sample-low-e',
      name: 'Low E',
      mimeType: 'audio/wav',
      data: new ArrayBuffer(8),
      updatedAt: new Date(0).toISOString(),
    });
    const library = new MemoryInstrumentLibrary(assets);
    const saved = await library.save(packageFixture(), ['generated', 'guitar']);

    expect(saved.instrument.name).toBe('Clean electric guitar');
    expect(saved.template?.prompt).toBe(saved.instrument.prompt);
    expect(saved.template?.targets.map(target => target.id)).toEqual(['low-e']);
    expect((await library.findExact('fretted', ' clean single-coil electric guitar, warm studio tone '))?.instrument.id)
      .toBe('guitar-clean-01');
    expect((await library.list('fretted')).map(item => item.instrument.id)).toEqual(['guitar-clean-01']);
    expect((await library.load('guitar-clean-01'))?.tags).toEqual(['generated', 'guitar']);
  });

  it('renames entries without changing their sample references', async () => {
    const assets = new MemoryAudioAssetStore();
    await assets.save({
      id: 'sample-low-e',
      name: 'Low E',
      mimeType: 'audio/wav',
      data: new ArrayBuffer(8),
      updatedAt: new Date(0).toISOString(),
    });
    const library = new MemoryInstrumentLibrary(assets);
    await library.save(packageFixture());

    const beforeRename = await library.load('guitar-clean-01');
    const renamed = await library.rename('guitar-clean-01', 'Studio Clean Guitar');
    expect(renamed.instrument.name).toBe('Studio Clean Guitar');
    expect(renamed.template?.prompt).toBe(beforeRename?.template?.prompt);
    expect(renamed.instrument.zones[0]?.assetId).toBe('sample-low-e');
  });

  it('preserves collections when tags are edited or an instrument is renamed', async () => {
    const assets = new MemoryAudioAssetStore();
    await assets.save({
      id: 'sample-low-e',
      name: 'Low E',
      mimeType: 'audio/wav',
      data: new ArrayBuffer(8),
      updatedAt: new Date(0).toISOString(),
    });
    const library = new MemoryInstrumentLibrary(assets);
    await library.save(packageFixture(), ['generated'], ['Ambient', 'Cinematic']);

    const originalTemplate = (await library.load('guitar-clean-01'))?.template;
    const tagsUpdated = await library.save(packageFixture(), ['reviewed']);
    expect(tagsUpdated.template).toEqual(originalTemplate);
    expect(tagsUpdated.tags).toEqual(['reviewed']);
    expect(tagsUpdated.collections).toEqual(['Ambient', 'Cinematic']);

    const renamed = await library.rename('guitar-clean-01', 'Film Guitar');
    expect(renamed.instrument.name).toBe('Film Guitar');
    expect(renamed.collections).toEqual(['Ambient', 'Cinematic']);
  });

  it('normalizes and deduplicates collection names', async () => {
    const assets = new MemoryAudioAssetStore();
    await assets.save({
      id: 'sample-low-e',
      name: 'Low E',
      mimeType: 'audio/wav',
      data: new ArrayBuffer(8),
      updatedAt: new Date(0).toISOString(),
    });
    const library = new MemoryInstrumentLibrary(assets);
    const saved = await library.save(packageFixture(), [], [' Ambient ', 'Ambient', '', 'Cinematic']);
    expect(saved.collections).toEqual(['Ambient', 'Cinematic']);
  });

  it('does not delete audio assets when a library entry is deleted', async () => {
    const assets = new MemoryAudioAssetStore();
    await assets.save({
      id: 'sample-low-e',
      name: 'Low E',
      mimeType: 'audio/wav',
      data: new ArrayBuffer(8),
      updatedAt: new Date(0).toISOString(),
    });
    const library = new MemoryInstrumentLibrary(assets);
    await library.save(packageFixture());
    await library.delete('guitar-clean-01');

    expect(await library.load('guitar-clean-01')).toBeUndefined();
    expect(await assets.load('sample-low-e')).toBeDefined();
  });

  it('allows an existing missing asset reference to remain while another sample is repaired', async () => {
    const assets = new MemoryAudioAssetStore();
    await assets.save({
      id: 'sample-low-e', name: 'Low E', mimeType: 'audio/wav',
      data: new ArrayBuffer(8), updatedAt: new Date(0).toISOString(),
    });
    const library = new MemoryInstrumentLibrary(assets);
    const original = await library.save(packageFixture());
    await assets.delete('sample-low-e');

    const retained = await library.save({ ...original.instrument, name: 'Clean guitar (repairing)' }, original.tags);
    expect(retained.instrument.zones[0]?.assetId).toBe('sample-low-e');

    await expect(library.save({
      ...retained.instrument,
      zones: retained.instrument.zones.map(zone => ({ ...zone, assetId: 'new-missing-asset' })),
    })).rejects.toThrow('missing audio asset');
  });

  it('rejects manifests whose sample references are missing', async () => {
    const library = new MemoryInstrumentLibrary(new MemoryAudioAssetStore());
    await expect(library.save(packageFixture())).rejects.toThrow('missing audio asset');
  });
});
