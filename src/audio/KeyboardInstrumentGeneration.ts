import type { AudioGenerationProvider } from '../ai/AudioGenerationProvider.js';
import type { AudioAssetStore, AudioSampleAsset } from './AudioAssetStore.js';
import type { InstrumentPackage, InstrumentSampleZone } from './InstrumentPackage.js';
import { createInstrumentGenerationPlan, validateInstrumentPackage } from './InstrumentPackage.js';

export const KEYBOARD_SAMPLE_ROOT_NOTES = [36, 48, 60, 72, 84] as const;
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export function midiNoteName(note: number): string { return NOTE_NAMES[note % 12]! + (Math.floor(note / 12) - 1); }

export interface KeyboardInstrumentGenerationOptions {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly durationSeconds?: number;
}
export interface KeyboardInstrumentProgress { readonly completed: number; readonly total: number; readonly message: string; }
export interface GeneratedKeyboardInstrument {
  readonly instrument: InstrumentPackage;
  readonly assets: readonly AudioSampleAsset[];
}

/** Generate five chromatic anchor samples and map the requested keyboard range between them. */
export async function generateKeyboardInstrument(
  provider: AudioGenerationProvider,
  store: AudioAssetStore,
  options: KeyboardInstrumentGenerationOptions,
  onProgress?: (progress: KeyboardInstrumentProgress) => void,
  signal?: AbortSignal,
): Promise<GeneratedKeyboardInstrument> {
  const name = options.name.trim();
  if (!name || name.length > 120) throw new Error('Instrument name must contain 1–120 characters.');
  const plan = createInstrumentGenerationPlan({ family: 'keyboard', noteMin: 36, noteMax: 96, velocityLayers: 1, prompt: options.prompt });
  const durationSeconds = options.durationSeconds ?? 5;
  if (!Number.isFinite(durationSeconds) || durationSeconds < 2 || durationSeconds > 20) throw new Error('Keyboard sample duration must be between 2 and 20 seconds.');
  const assets: AudioSampleAsset[] = [];
  try {
    const roots = KEYBOARD_SAMPLE_ROOT_NOTES;
    const boundaries = [36, 42, 54, 66, 78, 96];
    const zones: InstrumentSampleZone[] = [];
    for (let index = 0; index < roots.length; index += 1) {
      if (signal?.aborted) { const error = new Error('Keyboard instrument generation was cancelled.'); error.name = 'AbortError'; throw error; }
      const rootNote = roots[index]!;
      const noteName = midiNoteName(rootNote);
      const samplePrompt = 'Create an isolated, high-quality sustained ' + name + ' note at ' + noteName + ' (MIDI ' + rootNote + '). ' + plan.prompt + '. Single note only, no melody, no rhythm, no accompaniment, consistent tuning, clear natural attack and stable sustain, clean studio recording, no reverb tail, approximately ' + durationSeconds + ' seconds.';
      onProgress?.({ completed: index, total: roots.length, message: 'Generating ' + noteName + ' sample' });
      const generated = await provider.generateSample({ prompt: samplePrompt, durationSeconds }, undefined, signal);
      if (!generated.data.byteLength || !generated.mimeType.toLowerCase().startsWith('audio/')) throw new Error('Provider returned an invalid audio sample for ' + noteName + '.');
      const now = new Date().toISOString();
      const asset: AudioSampleAsset = {
        id: globalThis.crypto?.randomUUID?.() ?? 'vw-' + Date.now().toString(36) + '-' + index,
        name: name + ' - ' + noteName + '.mp3',
        mimeType: generated.mimeType,
        data: generated.data.slice(0),
        updatedAt: now,
        origin: { kind: 'ai-generated', providerId: generated.providerId || provider.id, jobId: generated.jobId, prompt: samplePrompt, createdAt: now },
      };
      await store.save(asset);
      assets.push(asset);
      zones.push({ id: 'key-' + rootNote, assetId: asset.id, rootNote, lowNote: boundaries[index]!, highNote: boundaries[index + 1]! - 1, lowVelocity: 1, highVelocity: 127, articulation: 'sustain' });
      onProgress?.({ completed: index + 1, total: roots.length, message: 'Generated ' + (index + 1) + ' of ' + roots.length + ' keyboard samples' });
    }
    const instrument: InstrumentPackage = {
      schemaVersion: 1, id: options.id, name, prompt: plan.prompt, family: 'keyboard', controller: 'piano-keys',
      noteMin: 36, noteMax: 95, velocityLayers: 1, zones, createdAt: new Date().toISOString(), generator: provider.id,
    };
    const errors = validateInstrumentPackage(instrument);
    if (errors.length) throw new Error('Generated keyboard instrument is invalid: ' + errors.join(' '));
    return { instrument, assets };
  } catch (error) {
    await Promise.allSettled(assets.map(asset => store.delete(asset.id)));
    throw error;
  }
}
