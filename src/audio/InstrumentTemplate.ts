import type { AudioAssetStore } from './AudioAssetStore.js';
import type { InstrumentArticulation, InstrumentEnvelope, InstrumentFamily, InstrumentPackage, ControllerLayout, InstrumentSampleZone } from './InstrumentPackage.js';

export interface InstrumentSampleTarget {
  readonly id: string;
  readonly rootNote: number;
  /** Note coverage bounds; optional for templates saved before range metadata was added. */
  readonly lowNote?: number;
  readonly highNote?: number;
  readonly lowVelocity: number;
  readonly highVelocity: number;
  readonly articulation: InstrumentArticulation;
  readonly roundRobinGroup?: string;
}

/** Provider-neutral recipe retained independently from generated audio assets. */
export interface InstrumentTemplate {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly family: InstrumentFamily;
  readonly controller: ControllerLayout;
  readonly noteMin: number;
  readonly noteMax: number;
  readonly velocityLayers: number;
  readonly articulations: readonly InstrumentArticulation[];
  readonly targets: readonly InstrumentSampleTarget[];
  readonly envelope?: InstrumentEnvelope;
  readonly generator?: string;
}

export interface InstrumentSampleCoverage {
  readonly totalTargets: number;
  readonly coveredTargets: number;
  readonly missingTargets: readonly InstrumentSampleTarget[];
  readonly coveragePercent: number;
}

export function createInstrumentTemplate(instrument: InstrumentPackage): InstrumentTemplate {
  return {
    schemaVersion: 1,
    id: instrument.id,
    name: instrument.name,
    prompt: instrument.prompt,
    family: instrument.family,
    controller: instrument.controller,
    noteMin: instrument.noteMin,
    noteMax: instrument.noteMax,
    velocityLayers: instrument.velocityLayers,
    articulations: [...new Set(instrument.zones.map(zone => zone.articulation))],
    targets: instrument.zones.map(zone => ({
      id: zone.id,
      rootNote: zone.rootNote,
      lowNote: zone.lowNote,
      highNote: zone.highNote,
      lowVelocity: zone.lowVelocity,
      highVelocity: zone.highVelocity,
      articulation: zone.articulation,
      ...(zone.roundRobinGroup ? { roundRobinGroup: zone.roundRobinGroup } : {}),
    })),
    ...(instrument.envelope ? { envelope: { ...instrument.envelope } } : {}),
    ...(instrument.generator ? { generator: instrument.generator } : {}),
  };
}

export function validateInstrumentTemplate(template: InstrumentTemplate): string[] {
  const errors: string[] = [];
  if (template.schemaVersion !== 1) errors.push('Unsupported instrument template schema version.');
  if (!template.id.trim() || !template.name.trim()) errors.push('Instrument template requires an ID and name.');
  if (!template.prompt.trim() || template.prompt.length > 2000) errors.push('Instrument template prompt must contain 1–2000 characters.');
  if (!Number.isInteger(template.noteMin) || !Number.isInteger(template.noteMax) ||
      template.noteMin < 0 || template.noteMax > 127 || template.noteMin > template.noteMax) {
    errors.push('Instrument template has an invalid MIDI note range.');
  }
  if (!Number.isInteger(template.velocityLayers) || template.velocityLayers < 1 || template.velocityLayers > 8) {
    errors.push('Instrument template has an invalid velocity layer count.');
  }
  if (!template.articulations.length) errors.push('Instrument template must define at least one articulation.');
  const ids = new Set<string>();
  for (const target of template.targets) {
    if (!target.id.trim() || ids.has(target.id)) errors.push('Instrument template target IDs must be non-empty and unique.');
    ids.add(target.id);
    if (!Number.isInteger(target.rootNote) || target.rootNote < template.noteMin || target.rootNote > template.noteMax) {
      errors.push('Instrument template target has an invalid root note: ' + target.id);
    }
    if ((target.lowNote !== undefined || target.highNote !== undefined) &&
        (!Number.isInteger(target.lowNote) || !Number.isInteger(target.highNote) || target.lowNote! < template.noteMin || target.highNote! > template.noteMax || target.lowNote! > target.rootNote || target.rootNote > target.highNote!)) {
      errors.push('Instrument template target has an invalid note range: ' + target.id);
    }
    if (!Number.isInteger(target.lowVelocity) || !Number.isInteger(target.highVelocity) ||
        target.lowVelocity < 1 || target.highVelocity > 127 || target.lowVelocity > target.highVelocity) {
      errors.push('Instrument template target has an invalid velocity range: ' + target.id);
    }
    if (!template.articulations.includes(target.articulation)) {
      errors.push('Instrument template target uses an undeclared articulation: ' + target.id);
    }
  }
  return errors;
}

/** Compares the saved recipe with the current package without modifying either. */
export function calculateInstrumentSampleCoverage(
  template: InstrumentTemplate,
  instrument: InstrumentPackage,
): InstrumentSampleCoverage {
  const zoneIds = new Set(instrument.zones.map(zone => zone.id));
  const missingTargets = template.targets.filter(target => !zoneIds.has(target.id));
  const totalTargets = template.targets.length;
  const coveredTargets = totalTargets - missingTargets.length;
  return {
    totalTargets,
    coveredTargets,
    missingTargets,
    coveragePercent: totalTargets === 0 ? 100 : Math.round((coveredTargets / totalTargets) * 100),
  };
}


/** Returns zones whose referenced binary audio assets are no longer present. */
export async function findMissingInstrumentAssets(
  instrument: InstrumentPackage,
  assets: AudioAssetStore,
): Promise<InstrumentSampleZone[]> {
  const checks = await Promise.all(instrument.zones.map(async zone => ({
    zone,
    asset: await assets.load(zone.assetId),
  })));
  return checks.filter(item => !item.asset).map(item => item.zone);
}
