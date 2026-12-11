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
  /** Optional custom ADSR; otherwise a natural plucked-string profile is assigned. */
  readonly envelope?: InstrumentEnvelope;
}
export interface FrettedInstrumentProgress { readonly completed: number; readonly total: number; readonly message: string; }
export interface GeneratedFrettedInstrument {
  readonly instrument: InstrumentPackage;
  readonly assets: readonly AudioSampleAsset[];
}

/** Generates one clean pluck per open guitar string; playback transposes across frets. */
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
  const assets: AudioSampleAsset[] = [];
  const zones: InstrumentSampleZone[] = [];
  try {
    for (let index = 0; index < FRETTED_OPEN_STRING_NOTES.length; index += 1) {
      if (signal?.aborted) { const error = new Error('Fretted instrument generation was cancelled.'); error.name = 'AbortError'; throw error; }
      const rootNote = FRETTED_OPEN_STRING_NOTES[index]!;
      const stringName = FRETTED_STRING_NAMES[index]!;
      onProgress?.({ completed: index, total: FRETTED_OPEN_STRING_NOTES.length, message: 'Generating ' + stringName + ' string' });
      const samplePrompt = 'Create one isolated, natural plucked guitar string note for the ' + stringName + ' open string (MIDI ' + rootNote + '). ' + prompt + '. Single note only, no chord, no rhythm, no accompaniment, clear pick attack, natural decay, dry studio recording, approximately ' + durationSeconds + ' seconds.';
      const generated = await provider.generateSample({ prompt: samplePrompt, durationSeconds }, undefined, signal);
      if (!generated.data.byteLength || !generated.mimeType.toLowerCase().startsWith('audio/')) throw new Error('Provider returned an invalid audio sample for ' + stringName + '.');
      const now = new Date().toISOString();
      const asset: AudioSampleAsset = {
        id: globalThis.crypto?.randomUUID?.() ?? 'vw-fret-' + Date.now().toString(36) + '-' + index,
        name: name + ' - ' + stringName + '.mp3', mimeType: generated.mimeType,
        data: generated.data.slice(0), updatedAt: now,
        origin: { kind: 'ai-generated', providerId: generated.providerId || provider.id, jobId: generated.jobId, prompt: samplePrompt, createdAt: now },
      };
      await store.save(asset); assets.push(asset);
      zones.push({ id: 'string-' + index, assetId: asset.id, rootNote, lowNote: Math.max(0, rootNote - 5), highNote: Math.min(127, rootNote + 19), lowVelocity: 1, highVelocity: 127, articulation: 'pluck' });
      onProgress?.({ completed: index + 1, total: FRETTED_OPEN_STRING_NOTES.length, message: 'Generated ' + (index + 1) + ' of 6 strings' });
    }
    const instrument: InstrumentPackage = {
      schemaVersion: 1, id: options.id, name, prompt, family: 'fretted', controller: 'guitar-fretboard',
      noteMin: 35, noteMax: 83, velocityLayers: 1, zones,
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
