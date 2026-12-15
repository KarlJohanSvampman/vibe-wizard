import type { AudioAssetStore, AudioSampleAsset } from './AudioAssetStore.js';
import type { InstrumentPackage, InstrumentSampleZone } from './InstrumentPackage.js';
import { validateInstrumentPackage } from './InstrumentPackage.js';
import { createDrumKitGenerationPlan, DEFAULT_DRUM_PADS, type DrumPadDefinition } from './DrumKitPreset.js';

export interface DrumKitAssetInput {
  readonly padId: string;
  readonly assetId: string;
  readonly lowVelocity?: number;
  readonly highVelocity?: number;
  readonly roundRobinGroup?: string;
}

export interface AssembleDrumKitOptions {
  readonly id: string;
  readonly kitName: string;
  readonly stylePrompt: string;
  readonly assets: readonly DrumKitAssetInput[];
  readonly createdAt?: string;
  readonly generator?: string;
  readonly pads?: readonly DrumPadDefinition[];
  readonly velocityLayers?: number;
  readonly roundRobinTakes?: number;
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
  const plan = createDrumKitGenerationPlan(options.kitName, options.stylePrompt, options.pads ?? DEFAULT_DRUM_PADS, options.velocityLayers ?? 3, options.roundRobinTakes ?? 2);
  const byPad = new Map<string, DrumKitAssetInput[]>();
  const assignmentKeys = new Set<string>();
  for (const item of options.assets) {
    if (!item.padId.trim() || !item.assetId.trim()) throw new Error('Each drum pad asset needs a pad ID and asset ID.');
    const assignmentKey = item.padId + ':' + item.assetId;
    if (assignmentKeys.has(assignmentKey)) throw new Error('Duplicate drum sample assignment: ' + item.padId);
    assignmentKeys.add(assignmentKey);
    const entries = byPad.get(item.padId) ?? [];
    entries.push(item);
    byPad.set(item.padId, entries);
  }
  const expected = new Set(plan.pads.map(pad => pad.padId));
  for (const padId of byPad.keys()) {
    if (!expected.has(padId)) throw new Error('Unknown drum pad in asset assignments: ' + padId);
  }
  const missing = plan.pads.filter(pad => !(byPad.get(pad.padId)?.length));
  if (missing.length) throw new Error('Missing generated audio for drum pads: ' + [...new Set(missing.map(pad => pad.label))].join(', '));

  const loaded = await Promise.all(plan.pads.map(async pad => {
    const assignments = byPad.get(pad.padId) ?? [];
    const matchIndex = assignments.findIndex(item => (item.lowVelocity ?? 1) === pad.lowVelocity && (item.highVelocity ?? 127) === pad.highVelocity && (item.roundRobinGroup ?? '') === pad.roundRobinGroup);
    const assignment = matchIndex >= 0 ? assignments.splice(matchIndex, 1)[0] : assignments.length === 1 && assignments[0]!.lowVelocity === undefined ? assignments[0] : assignments.shift();
    if (!assignment) throw new Error('Missing generated audio for ' + pad.label + ' velocity ' + pad.lowVelocity + '–' + pad.highVelocity + '.');
    const asset = await store.load(assignment.assetId);
    if (!asset) throw new Error('Audio asset not found for ' + pad.label + ': ' + assignment.assetId);
    if (!asset.data.byteLength) throw new Error('Audio asset is empty for ' + pad.label + ': ' + assignment.assetId);
    if (!asset.mimeType.toLowerCase().startsWith('audio/')) throw new Error('Asset is not identified as audio for ' + pad.label + ': ' + assignment.assetId);
    return { pad, asset };
  }));

  const zones: InstrumentSampleZone[] = loaded.map(({ pad, asset }) => ({
    id: 'pad-' + pad.padId + '-v' + pad.lowVelocity + '-' + pad.highVelocity + '-' + pad.take,
    assetId: asset.id, rootNote: pad.midiNote, lowNote: pad.midiNote, highNote: pad.midiNote,
    lowVelocity: pad.lowVelocity, highVelocity: pad.highVelocity, articulation: 'one-shot', roundRobinGroup: pad.roundRobinGroup,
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
    velocityLayers: Math.max(1, new Set(zones.map(zone => zone.lowVelocity + '-' + zone.highVelocity)).size),
    zones,
    createdAt: options.createdAt ?? new Date().toISOString(),
    ...(options.generator ? { generator: options.generator } : {}),
  };
  const errors = validateInstrumentPackage(instrument);
  if (errors.length) throw new Error('Assembled drum kit is invalid: ' + errors.join(' '));
  return { instrument, assets: [...new Map(loaded.map(item => [item.asset.id, item.asset])).values()] };
}
