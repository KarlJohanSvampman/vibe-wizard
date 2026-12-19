import { describe, expect, it } from 'vitest';
import {
  calculateInstrumentSampleCoverage,
  createInstrumentTemplate,
  findMissingInstrumentAssets,
  validateInstrumentTemplate,
} from './InstrumentTemplate.js';
import type { InstrumentPackage } from './InstrumentPackage.js';
import { MemoryAudioAssetStore } from './AudioAssetStore.js';

function fixture(): InstrumentPackage {
  return {
    schemaVersion: 1, id: 'keys-01', name: 'Warm keys', prompt: 'Warm electric piano',
    family: 'keyboard', controller: 'piano-keys', noteMin: 48, noteMax: 72,
    velocityLayers: 2, createdAt: new Date(0).toISOString(),
    zones: [
      { id: 'soft-c4', assetId: 'asset-soft', rootNote: 60, lowNote: 48, highNote: 72, lowVelocity: 1, highVelocity: 63, articulation: 'sustain' },
      { id: 'hard-c4', assetId: 'asset-hard', rootNote: 60, lowNote: 48, highNote: 72, lowVelocity: 64, highVelocity: 127, articulation: 'sustain' },
    ],
  };
}

describe('instrument templates', () => {
  it('creates a provider-neutral recipe from an instrument package', () => {
    const template = createInstrumentTemplate(fixture());
    expect(validateInstrumentTemplate(template)).toEqual([]);
    expect(template.prompt).toBe('Warm electric piano');
    expect(template.targets.map(target => target.id)).toEqual(['soft-c4', 'hard-c4']);
    expect(template.articulations).toEqual(['sustain']);
  });

  it('reports missing sample targets without changing existing zones', () => {
    const instrument = fixture();
    const template = createInstrumentTemplate(instrument);
    const partial = { ...instrument, zones: [instrument.zones[0]!] };
    const coverage = calculateInstrumentSampleCoverage(template, partial);

    expect(coverage.totalTargets).toBe(2);
    expect(coverage.coveredTargets).toBe(1);
    expect(coverage.coveragePercent).toBe(50);
    expect(coverage.missingTargets.map(target => target.id)).toEqual(['hard-c4']);
    expect(partial.zones[0]?.assetId).toBe('asset-soft');
  });

  it('detects missing binary assets independently of template target coverage', async () => {
    const instrument = fixture();
    const assets = new MemoryAudioAssetStore();
    await assets.save({
      id: 'asset-soft', name: 'Soft C4', mimeType: 'audio/wav',
      data: new ArrayBuffer(8), updatedAt: new Date(0).toISOString(),
    });

    const missing = await findMissingInstrumentAssets(instrument, assets);
    expect(missing.map(zone => zone.id)).toEqual(['hard-c4']);
    expect(calculateInstrumentSampleCoverage(createInstrumentTemplate(instrument), instrument).coveragePercent).toBe(100);
  });

  it('rejects invalid and duplicate target definitions', () => {
    const template = createInstrumentTemplate(fixture());
    const invalid = {
      ...template,
      targets: [
        template.targets[0]!,
        { ...template.targets[1]!, id: template.targets[0]!.id, highVelocity: 200 },
      ],
    };
    expect(validateInstrumentTemplate(invalid).join(' ')).toContain('unique');
    expect(validateInstrumentTemplate(invalid).join(' ')).toContain('velocity');
  });

  it('treats a template with no requested targets as fully covered', () => {
    const template = { ...createInstrumentTemplate(fixture()), targets: [] };
    expect(calculateInstrumentSampleCoverage(template, fixture()).coveragePercent).toBe(100);
  });
});
