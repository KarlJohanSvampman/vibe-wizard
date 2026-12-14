import type { AudioGenerationProvider } from '../ai/AudioGenerationProvider.js';
import type { AudioAssetStore, AudioSampleAsset } from './AudioAssetStore.js';
import type { InstrumentEnvelope, InstrumentPackage, InstrumentSampleZone } from './InstrumentPackage.js';
import { validateInstrumentPackage } from './InstrumentPackage.js';

export const FRETTED_OPEN_STRING_NOTES = [40, 45, 50, 55, 59, 64] as const;
export const FRETTED_STRING_NAMES = ['Low E', 'A', 'D', 'G', 'B', 'High E'] as const;

export interface FrettedInstrumentGenerationOptions {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly durationSeconds?: number;
  /** Separate soft, medium and hard pluck recordings. Defaults to three layers. */
  readonly velocityLayers?: number;
  /** Alternate takes per string and velocity layer, rotated during playback. */
  readonly attackVariations?: number;
  /** Optional custom ADSR; otherwise a natural plucked-string profile is assigned. */
  readonly envelope?: InstrumentEnvelope;
}
export interface FrettedInstrumentProgress { readonly completed: number; readonly total: number; readonly message: string; }
export interface GeneratedFrettedInstrument {
  readonly instrument: InstrumentPackage;
  readonly assets: readonly AudioSampleAsset[];
}

/** Generate velocity-sensitive, round-robin plucks for all six open strings. */
export async function generateFrettedInstrument(
  provider: AudioGenerationProvider,
  store: AudioAssetStore,
  options: FrettedInstrumentGenerationOptions,
  onProgress?: (progress: FrettedInstrumentProgress) => void,
  signal?: AbortSignal,
): Promise<GeneratedFrettedInstrument> {
  const name = options.name.trim();
  if (!name || name.length > 120) throw new Error('Instrument name must contain 1–120 characters.');
  const prompt = options.prompt.trim();
  if (!prompt || prompt.length > 2000) throw new Error('Instrument prompt must contain 1–2000 characters.');
  const durationSeconds = options.durationSeconds ?? 4;
  if (!Number.isFinite(durationSeconds) || durationSeconds < 1 || durationSeconds > 15) throw new Error('Fretted sample duration must be between 1 and 15 seconds.');
  const velocityLayers = options.velocityLayers ?? 3;
  if (![1, 2, 3].includes(velocityLayers)) throw new Error('Fretted generation supports 1–3 velocity layers.');
  const attackVariations = options.attackVariations ?? 2;
  if (!Number.isInteger(attackVariations) || attackVariations < 1 || attackVariations > 4) throw new Error('Fretted attack variations must be between 1 and 4.');
  const velocityBands = velocityLayers === 1 ? [[1, 127]] : velocityLayers === 2 ? [[1, 63], [64, 127]] : [[1, 42], [43, 84], [85, 127]];
  const total = FRETTED_OPEN_STRING_NOTES.length * velocityBands.length * attackVariations;
  const assets: AudioSampleAsset[] = [];
  const zones: InstrumentSampleZone[] = [];
  let completed = 0;
  try {
    for (let index = 0; index < FRETTED_OPEN_STRING_NOTES.length; index += 1) {
      if (signal?.aborted) { const error = new Error('Fretted instrument generation was cancelled.'); error.name = 'AbortError'; throw error; }
      const rootNote = FRETTED_OPEN_STRING_NOTES[index]!;
      const stringName = FRETTED_STRING_NAMES[index]!;
      for (let layer = 0; layer < velocityBands.length; layer += 1) {
        const [lowVelocity, highVelocity] = velocityBands[layer]!;
        const dynamics = velocityBands.length === 1 ? 'natural performance dynamics' : layer === 0
          ? 'very soft, gentle finger or pick attack with a warm subdued tone'
          : layer === 1 ? 'medium-strength natural pluck with balanced brightness'
          : 'hard, forceful pick attack with a bright, energetic transient';
        for (let variation = 0; variation < attackVariations; variation += 1) {
          if (signal?.aborted) { const error = new Error('Fretted instrument generation was cancelled.'); error.name = 'AbortError'; throw error; }
          const samplePrompt = 'Create one isolated, natural plucked guitar string note for the ' + stringName + ' open string (MIDI ' + rootNote + '), performed with ' + dynamics + '. ' + prompt + '. Take ' + (variation + 1) + ' of ' + attackVariations + ': vary the natural pick/finger transient and subtle performance detail without changing pitch or instrument identity. Single note only, no chord, no rhythm, no accompaniment, clear attack, natural decay, dry studio recording, approximately ' + durationSeconds + ' seconds.';
          onProgress?.({ completed, total, message: 'Generating ' + stringName + ' · velocity ' + (layer + 1) + ' · take ' + (variation + 1) });
          const generated = await provider.generateSample({ prompt: samplePrompt, durationSeconds }, undefined, signal);
          if (!generated.data.byteLength || !generated.mimeType.toLowerCase().startsWith('audio/')) throw new Error('Provider returned an invalid audio sample for ' + stringName + '.');
          const now = new Date().toISOString();
          const asset: AudioSampleAsset = {
            id: globalThis.crypto?.randomUUID?.() ?? 'vw-fret-' + Date.now().toString(36) + '-' + completed,
            name: name + ' - ' + stringName + ' - velocity ' + (layer + 1) + ' - take ' + (variation + 1),
            mimeType: generated.mimeType, data: generated.data.slice(0), updatedAt: now,
            origin: { kind: 'ai-generated', providerId: generated.providerId || provider.id, jobId: generated.jobId, prompt: samplePrompt, createdAt: now },
          };
          await store.save(asset); assets.push(asset);
          zones.push({
            id: 'string-' + index + '-v' + (layer + 1) + '-take-' + (variation + 1),
            assetId: asset.id, rootNote,
            lowNote: Math.max(0, rootNote - 5), highNote: Math.min(127, rootNote + 19),
            lowVelocity, highVelocity, articulation: 'pluck',
            roundRobinGroup: 'string-' + index + '-v' + (layer + 1),
          });
          completed += 1;
          onProgress?.({ completed, total, message: 'Generated ' + completed + ' of ' + total + ' fretted samples' });
        }
      }
    }
    const instrument: InstrumentPackage = {
      schemaVersion: 1, id: options.id, name, prompt, family: 'fretted', controller: 'guitar-fretboard',
      noteMin: 35, noteMax: 83, velocityLayers, zones,
      envelope: options.envelope ?? { attackSeconds: 0.004, decaySeconds: 0.42, sustainLevel: 0.32, releaseSeconds: 0.18 },
      createdAt: new Date().toISOString(), generator: provider.id,
    };
    const errors = validateInstrumentPackage(instrument);
    if (errors.length) throw new Error('Generated fretted instrument is invalid: ' + errors.join(' '));
    return { instrument, assets };
  } catch (error) {
    await Promise.allSettled(assets.map(asset => store.delete(asset.id)));
    throw error;
  }
}
