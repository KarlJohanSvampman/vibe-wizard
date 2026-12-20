import type { AudioGenerationProvider } from '../ai/AudioGenerationProvider.js';
import type { AudioAssetStore, AudioSampleAsset } from './AudioAssetStore.js';
import type { InstrumentPackage, InstrumentSampleZone } from './InstrumentPackage.js';
import { validateInstrumentPackage } from './InstrumentPackage.js';
import type { InstrumentLibraryStore, SavedInstrument } from './InstrumentLibrary.js';
import type { InstrumentSampleTarget, InstrumentTemplate } from './InstrumentTemplate.js';
import { FRETTED_OPEN_STRING_NOTES, FRETTED_STRING_NAMES } from './FrettedInstrumentGeneration.js';
import { DEFAULT_DRUM_PADS } from './DrumKitPreset.js';
import { KEYBOARD_SAMPLE_ROOT_NOTES, midiNoteName } from './KeyboardInstrumentGeneration.js';

export interface RegenerateInstrumentSampleOptions {
  readonly durationSeconds?: number;
  readonly signal?: AbortSignal;
}

export interface RegeneratedInstrumentSample {
  readonly saved: SavedInstrument;
  readonly asset: AudioSampleAsset;
  readonly replacedAssetId?: string;
}

function resolveTargetRange(
  template: InstrumentTemplate,
  target: InstrumentSampleTarget,
): { lowNote: number; highNote: number } {
  if (target.lowNote !== undefined && target.highNote !== undefined) {
    return { lowNote: target.lowNote, highNote: target.highNote };
  }
  if (template.family === 'keyboard') {
    const index = KEYBOARD_SAMPLE_ROOT_NOTES.indexOf(target.rootNote as typeof KEYBOARD_SAMPLE_ROOT_NOTES[number]);
    if (index < 0) throw new Error('This legacy keyboard target has no recoverable note range: ' + target.id);
    const roots = KEYBOARD_SAMPLE_ROOT_NOTES;
    const boundaries = [36, ...roots.slice(0, -1).map((root, i) => Math.floor((root + roots[i + 1]!) / 2) + 1), 96];
    return { lowNote: boundaries[index]!, highNote: boundaries[index + 1]! - 1 };
  }
  if (template.family === 'drum-pad') {
    return { lowNote: target.rootNote, highNote: target.rootNote };
  }
  if (template.family === 'fretted') {
    const index = FRETTED_OPEN_STRING_NOTES.indexOf(target.rootNote as typeof FRETTED_OPEN_STRING_NOTES[number]);
    if (index < 0) throw new Error('This legacy fretted target has no recoverable note range: ' + target.id);
    return { lowNote: Math.max(template.noteMin, target.rootNote - 5), highNote: Math.min(template.noteMax, target.rootNote + 19) };
  }
  throw new Error('Targeted regeneration is not yet supported for ' + template.family + ' instruments.');
}

function buildSamplePrompt(template: InstrumentTemplate, target: InstrumentSampleTarget): {
  prompt: string;
  durationSeconds: number;
  label: string;
} {
  const velocityPosition = target.lowVelocity <= 42 ? 'very soft, gentle performance' :
    target.lowVelocity <= 63 ? 'soft, gentle performance' :
    target.lowVelocity <= 84 ? 'medium-strength performance' : 'strong, forceful performance';
  const take = Number(target.id.match(/(?:take-|attack-)(\d+)$|-(\d+)$/)?.slice(1).find(Boolean) ?? 1);
  if (template.family === 'keyboard') {
    const note = midiNoteName(target.rootNote);
    const attack = target.articulation === 'attack';
    const durationSeconds = attack ? 0.8 : 5;
    const prompt = 'Create one isolated, high-quality ' + (attack ? 'natural initial transient and attack' : 'stable, loop-friendly sustained tone') +
      ' of a ' + template.name + ' note at ' + note + ' (MIDI ' + target.rootNote + '), played ' + velocityPosition +
      '. ' + template.prompt + '. ' + (attack ? 'Alternate attack take ' + take + ' with a naturally varied strike and transient; keep pitch and instrument identity unchanged. Short natural attack, no long sustain or reverb.' :
      'Clean studio recording, no reverb tail, stable sustain.') + ' Single note only, no melody, rhythm or accompaniment, consistent tuning.';
    return { prompt, durationSeconds, label: note + ' ' + target.articulation };
  }
  if (template.family === 'drum-pad') {
    const pad = DEFAULT_DRUM_PADS.find(item => item.midiNote === target.rootNote);
    const durationSeconds = 2;
    const padDescription = pad
      ? pad.promptHint
      : 'isolated drum or percussion hit at MIDI note ' + target.rootNote;
    const prompt = template.prompt + ', ' + padDescription + ', ' + velocityPosition +
      '. Generate alternate one-shot take ' + take + ' with a naturally varied transient and timbre while keeping the same drum role and kit identity. ' +
      'Single isolated hit only, no beat, no loop, no other instruments, clean studio recording, approximately 2 seconds.';
    return { prompt, durationSeconds, label: (pad?.label ?? 'MIDI ' + target.rootNote) + ' one-shot' };
  }
  if (template.family === 'fretted') {
    const index = FRETTED_OPEN_STRING_NOTES.indexOf(target.rootNote as typeof FRETTED_OPEN_STRING_NOTES[number]);
    if (index < 0) throw new Error('Fretted target root note is not a supported open string: ' + target.rootNote);
    const stringName = FRETTED_STRING_NAMES[index]!;
    const durationSeconds = 4;
    const prompt = 'Create one isolated, natural plucked guitar string note for the ' + stringName + ' open string (MIDI ' + target.rootNote +
      '), performed with ' + velocityPosition + '. ' + template.prompt + '. Alternate take ' + take +
      ': vary the natural pick/finger transient and subtle performance detail without changing pitch or instrument identity. ' +
      'Single note only, no chord, rhythm or accompaniment, clear attack, natural decay, dry studio recording.';
    return { prompt, durationSeconds, label: stringName + ' pluck' };
  }
  throw new Error('Targeted regeneration is not yet supported for ' + template.family + ' instruments.');
}

/**
 * Regenerates exactly one saved target and updates only its asset reference.
 * The previous asset is deliberately retained for undo/history and other references.
 */
export async function regenerateInstrumentSample(
  provider: AudioGenerationProvider,
  assets: AudioAssetStore,
  library: InstrumentLibraryStore,
  instrumentId: string,
  targetId: string,
  options: RegenerateInstrumentSampleOptions = {},
): Promise<RegeneratedInstrumentSample> {
  const saved = await library.load(instrumentId);
  if (!saved) throw new Error('Instrument not found in library: ' + instrumentId);
  const template = saved.template;
  if (!template) throw new Error('This saved instrument has no regeneration template.');
  const target = template.targets.find(item => item.id === targetId);
  if (!target) throw new Error('Sample target not found in instrument template: ' + targetId);
  if (options.signal?.aborted) {
    const error = new Error('Sample regeneration was cancelled.');
    error.name = 'AbortError';
    throw error;
  }

  const currentZone = saved.instrument.zones.find(zone => zone.id === target.id);
  const range = currentZone
    ? { lowNote: currentZone.lowNote, highNote: currentZone.highNote }
    : resolveTargetRange(template, target);
  const task = buildSamplePrompt(template, target);
  const durationSeconds = options.durationSeconds ?? task.durationSeconds;
  if (!Number.isFinite(durationSeconds) || durationSeconds < 1 || durationSeconds > 20) {
    throw new Error('Regenerated sample duration must be between 1 and 20 seconds.');
  }
  const generated = await provider.generateSample({ prompt: task.prompt, durationSeconds }, undefined, options.signal);
  if (!generated.data.byteLength || !generated.mimeType.toLowerCase().startsWith('audio/')) {
    throw new Error('Provider returned an invalid audio sample for ' + task.label + '.');
  }

  const now = new Date().toISOString();
  const asset: AudioSampleAsset = {
    id: globalThis.crypto?.randomUUID?.() ?? 'vw-regenerated-' + Date.now().toString(36),
    name: saved.instrument.name + ' - ' + task.label + ' - regenerated',
    mimeType: generated.mimeType,
    data: generated.data.slice(0),
    updatedAt: now,
    origin: {
      kind: 'ai-generated',
      providerId: generated.providerId || provider.id,
      jobId: generated.jobId,
      prompt: task.prompt,
      createdAt: now,
    },
  };

  const replacement: InstrumentSampleZone = currentZone
    ? { ...currentZone, assetId: asset.id }
    : {
      id: target.id,
      assetId: asset.id,
      rootNote: target.rootNote,
      ...range,
      lowVelocity: target.lowVelocity,
      highVelocity: target.highVelocity,
      articulation: target.articulation,
      ...(target.roundRobinGroup ? { roundRobinGroup: target.roundRobinGroup } : {}),
    };
  const zones = currentZone
    ? saved.instrument.zones.map(zone => zone.id === target.id ? replacement : zone)
    : [...saved.instrument.zones, replacement];
  const instrument: InstrumentPackage = { ...saved.instrument, zones };
  const errors = validateInstrumentPackage(instrument);
  if (errors.length) throw new Error('Regenerated instrument would be invalid: ' + errors.join(' '));

  await assets.save(asset);
  try {
    const updated = await library.save(instrument, saved.tags, saved.collections, template);
    return {
      saved: updated,
      asset,
      ...(currentZone ? { replacedAssetId: currentZone.assetId } : {}),
    };
  } catch (error) {
    await assets.delete(asset.id).catch(() => undefined);
    throw error;
  }
}
