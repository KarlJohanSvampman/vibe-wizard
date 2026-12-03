import type { AudioAssetStore, AudioSampleAsset } from './AudioAssetStore.js';
import type { InstrumentPackage, InstrumentSampleZone } from './InstrumentPackage.js';
import { validateInstrumentPackage } from './InstrumentPackage.js';
import { createDrumKitGenerationPlan, DEFAULT_DRUM_PADS, type DrumPadDefinition } from './DrumKitPreset.js';

export interface DrumKitAssetInput {
  readonly padId: string;
  readonly assetId: string;
}

export interface AssembleDrumKitOptions {
  readonly id: string;
  readonly kitName: string;
  readonly stylePrompt: string;
  readonly assets: readonly DrumKitAssetInput[];
  readonly createdAt?: string;
  readonly generator?: string;
  readonly pads?: readonly DrumPadDefinition[];
}

export interface AssembledDrumKit {
  readonly instrument: InstrumentPackage;
  readonly assets: readonly AudioSampleAsset[];
}

/**
 * Builds a one-shot instrument manifest from already-generated audio assets.
 * This deliberately does not generate audio or write project state; callers can
 * persist the returned manifest alongside the normal AudioAssetStore assets.
 */
export async function assembleDrumKitPackage(
  store: AudioAssetStore,
  options: AssembleDrumKitOptions,
): Promise<AssembledDrumKit> {
  const id = options.id.trim();
  if (!id || id.length > 120) throw new Error('Drum kit ID must contain 1–120 characters.');
  const plan = createDrumKitGenerationPlan(options.kitName, options.stylePrompt, options.pads ?? DEFAULT_DRUM_PADS);
  const byPad = new Map<string, string>();
  for (const item of options.assets) {
    if (!item.padId.trim() || !item.assetId.trim()) throw new Error('Each drum pad asset needs a pad ID and asset ID.');
    if (byPad.has(item.padId)) throw new Error('Only one primary one-shot asset may be assigned to each pad: ' + item.padId);
    byPad.set(item.padId, item.assetId);
  }
  const expected = new Set(plan.pads.map(pad => pad.padId));
  for (const padId of byPad.keys()) {
    if (!expected.has(padId)) throw new Error('Unknown drum pad in asset assignments: ' + padId);
  }
  const missing = plan.pads.filter(pad => !byPad.has(pad.padId));
  if (missing.length) throw new Error('Missing generated audio for drum pads: ' + missing.map(pad => pad.label).join(', '));

  const loaded = await Promise.all(plan.pads.map(async pad => {
    const assetId = byPad.get(pad.padId)!;
    const asset = await store.load(assetId);
    if (!asset) throw new Error('Audio asset not found for ' + pad.label + ': ' + assetId);
    if (!asset.data.byteLength) throw new Error('Audio asset is empty for ' + pad.label + ': ' + assetId);
    if (!asset.mimeType.toLowerCase().startsWith('audio/')) {
      throw new Error('Asset is not identified as audio for ' + pad.label + ': ' + assetId);
    }
    return { pad, asset };
  }));

  const zones: InstrumentSampleZone[] = loaded.map(({ pad, asset }) => ({
    id: 'pad-' + pad.padId,
    assetId: asset.id,
    rootNote: pad.midiNote,
    lowNote: pad.midiNote,
    highNote: pad.midiNote,
    lowVelocity: 1,
    highVelocity: 127,
    articulation: 'one-shot',
  }));
  const instrument: InstrumentPackage = {
    schemaVersion: 1,
    id,
    name: plan.kitName,
    prompt: plan.stylePrompt,
    family: 'drum-pad',
    controller: 'drum-pads',
    noteMin: Math.min(...plan.pads.map(pad => pad.midiNote)),
    noteMax: Math.max(...plan.pads.map(pad => pad.midiNote)),
    velocityLayers: 1,
    zones,
    createdAt: options.createdAt ?? new Date().toISOString(),
    ...(options.generator ? { generator: options.generator } : {}),
  };
  const errors = validateInstrumentPackage(instrument);
  if (errors.length) throw new Error('Assembled drum kit is invalid: ' + errors.join(' '));
  return { instrument, assets: loaded.map(item => item.asset) };
}
