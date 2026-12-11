import type { AudioGenerationProvider } from '../ai/AudioGenerationProvider.js';
import type { AudioAssetStore, AudioSampleAsset } from './AudioAssetStore.js';
import type { InstrumentEnvelope, InstrumentPackage, InstrumentSampleZone } from './InstrumentPackage.js';
import { createInstrumentGenerationPlan, validateInstrumentPackage } from './InstrumentPackage.js';

export const KEYBOARD_SAMPLE_ROOT_NOTES = [36, 42, 48, 54, 60, 66, 72, 78, 84, 90] as const;
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export function midiNoteName(note: number): string { return NOTE_NAMES[note % 12]! + (Math.floor(note / 12) - 1); }

export interface KeyboardInstrumentGenerationOptions {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly durationSeconds?: number;
  readonly velocityLayers?: number;
  /** Number of alternate attack recordings per pitch and velocity layer (1–4). */
  readonly attackVariations?: number;
  /** Optional custom ADSR; otherwise a natural piano-style profile is assigned. */
  readonly envelope?: InstrumentEnvelope;
}
export interface KeyboardInstrumentProgress { readonly completed: number; readonly total: number; readonly message: string; }
export interface GeneratedKeyboardInstrument {
  readonly instrument: InstrumentPackage;
  readonly assets: readonly AudioSampleAsset[];
}

/** Generate closely spaced anchor pitches at each requested velocity layer to minimize transposition. */
export async function generateKeyboardInstrument(
  provider: AudioGenerationProvider,
  store: AudioAssetStore,
  options: KeyboardInstrumentGenerationOptions,
  onProgress?: (progress: KeyboardInstrumentProgress) => void,
  signal?: AbortSignal,
): Promise<GeneratedKeyboardInstrument> {
  const name = options.name.trim();
  if (!name || name.length > 120) throw new Error('Instrument name must contain 1–120 characters.');
  const velocityLayers = options.velocityLayers ?? 3;
  if (![1, 2, 3].includes(velocityLayers)) throw new Error('Keyboard generation supports 1–3 velocity layers.');
  const plan = createInstrumentGenerationPlan({ family: 'keyboard', noteMin: 36, noteMax: 95, velocityLayers, prompt: options.prompt });
  const attackVariations = options.attackVariations ?? 2;
  if (!Number.isInteger(attackVariations) || attackVariations < 1 || attackVariations > 4) throw new Error('Keyboard attack variations must be between 1 and 4.');
  const durationSeconds = options.durationSeconds ?? 5;
  if (!Number.isFinite(durationSeconds) || durationSeconds < 2 || durationSeconds > 20) throw new Error('Keyboard sample duration must be between 2 and 20 seconds.');
  const assets: AudioSampleAsset[] = [];
  try {
    const roots = KEYBOARD_SAMPLE_ROOT_NOTES;
    const boundaries = [36, ...roots.slice(0, -1).map((root, index) => Math.floor((root + roots[index + 1]!) / 2) + 1), 96];
    const velocityBands = velocityLayers === 1 ? [[1, 127]] : velocityLayers === 2 ? [[1, 63], [64, 127]] : [[1, 42], [43, 84], [85, 127]];
    const zones: InstrumentSampleZone[] = [];
    const total = roots.length * velocityBands.length * (attackVariations + 1);
    let completed = 0;
    for (let index = 0; index < roots.length; index += 1) {
      const rootNote = roots[index]!;
      const noteName = midiNoteName(rootNote);
      for (let layer = 0; layer < velocityBands.length; layer += 1) {
        if (signal?.aborted) { const error = new Error('Keyboard instrument generation was cancelled.'); error.name = 'AbortError'; throw error; }
        const [lowVelocity, highVelocity] = velocityBands[layer]!;
        const dynamics = velocityBands.length === 1 ? 'natural performance dynamics' : layer === 0 ? 'very soft pianissimo performance, gentle attack' : layer === 1 ? 'medium mezzo-forte performance, balanced attack' : 'strong fortissimo performance, powerful attack';
        const tasks: { articulation: 'attack' | 'sustain'; variation: number }[] = [
          ...Array.from({ length: attackVariations }, (_, variation) => ({ articulation: 'attack' as const, variation })),
          { articulation: 'sustain' as const, variation: 0 },
        ];
        for (const task of tasks) {
          if (signal?.aborted) { const error = new Error('Keyboard instrument generation was cancelled.'); error.name = 'AbortError'; throw error; }
          const { articulation, variation } = task;
          const articulationPrompt = articulation === 'attack'
            ? 'Capture only the natural initial transient and attack of'
            : 'Create a stable, loop-friendly sustained tone of';
          const variationPrompt = articulation === 'attack' ? ' Alternate performance take ' + (variation + 1) + ' with a naturally varied strike, transient and subtle timbral response; do not change pitch or instrument identity.' : '';
          const samplePrompt = 'Create an isolated, high-quality ' + articulationPrompt + ' a ' + name + ' note at ' + noteName + ' (MIDI ' + rootNote + '), played ' + dynamics + '. ' + plan.prompt + '.' + variationPrompt + ' Single note only, no melody, no rhythm, no accompaniment, consistent tuning. ' + (articulation === 'attack' ? 'Short natural attack, approximately 0.6 seconds, no long sustain or reverb.' : 'Stable sustain, clean studio recording, no reverb tail, approximately ' + durationSeconds + ' seconds.');
          onProgress?.({ completed, total, message: 'Generating ' + noteName + ' · ' + articulation + (articulation === 'attack' ? ' take ' + (variation + 1) : '') + ' · velocity ' + (layer + 1) });
          const generated = await provider.generateSample({ prompt: samplePrompt, durationSeconds: articulation === 'attack' ? 0.8 : durationSeconds }, undefined, signal);
          if (!generated.data.byteLength || !generated.mimeType.toLowerCase().startsWith('audio/')) throw new Error('Provider returned an invalid audio sample for ' + noteName + '.');
          const now = new Date().toISOString();
          const asset: AudioSampleAsset = {
            id: globalThis.crypto?.randomUUID?.() ?? 'vw-' + Date.now().toString(36) + '-' + completed,
            name: name + ' - ' + noteName + ' - ' + articulation + (articulation === 'attack' ? ' take ' + (variation + 1) : '') + ' - velocity ' + (layer + 1),
            mimeType: generated.mimeType, data: generated.data.slice(0), updatedAt: now,
            origin: { kind: 'ai-generated', providerId: generated.providerId || provider.id, jobId: generated.jobId, prompt: samplePrompt, createdAt: now },
          };
          await store.save(asset); assets.push(asset);
          zones.push({ id: 'key-' + rootNote + '-v' + (layer + 1) + '-' + articulation + (articulation === 'attack' ? '-' + (variation + 1) : ''), assetId: asset.id, rootNote, lowNote: boundaries[index]!, highNote: boundaries[index + 1]! - 1, lowVelocity, highVelocity, articulation, ...(articulation === 'attack' ? { roundRobinGroup: 'key-' + rootNote + '-v' + (layer + 1) + '-attack' } : {}) });
          completed += 1;
          onProgress?.({ completed, total, message: 'Generated ' + completed + ' of ' + total + ' keyboard samples' });
        }
      }
    }
    const instrument: InstrumentPackage = {
      schemaVersion: 1, id: options.id, name, prompt: plan.prompt, family: 'keyboard', controller: 'piano-keys',
      noteMin: 36, noteMax: 95, velocityLayers, zones,
      envelope: options.envelope ?? { attackSeconds: 0.012, decaySeconds: 0.24, sustainLevel: 0.82, releaseSeconds: 0.65 },
      createdAt: new Date().toISOString(), generator: provider.id,
    };
    const errors = validateInstrumentPackage(instrument);
    if (errors.length) throw new Error('Generated keyboard instrument is invalid: ' + errors.join(' '));
    return { instrument, assets };
  } catch (error) {
    await Promise.allSettled(assets.map(asset => store.delete(asset.id)));
    throw error;
  }
}
