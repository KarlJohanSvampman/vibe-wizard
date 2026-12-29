import type { AudioGenerationProvider } from '../ai/AudioGenerationProvider.js';
import type { AudioAssetStore, AudioSampleAsset } from './AudioAssetStore.js';
import type { InstrumentPackage } from './InstrumentPackage.js';
import { generateKeyboardInstrument } from './KeyboardInstrumentGeneration.js';
import { generateFrettedInstrument } from './FrettedInstrumentGeneration.js';
import { generateDrumKit } from './DrumKitGeneration.js';
import { DEFAULT_DRUM_PADS } from './DrumKitPreset.js';

export type WorkshopInstrumentFamily = 'keyboard' | 'fretted' | 'drum-pad';

export interface InstrumentWorkshopOptions {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly family: WorkshopInstrumentFamily;
  readonly durationSeconds?: number;
  readonly velocityLayers?: number;
  readonly roundRobinTakes?: number;
  readonly attackVariations?: number;
  readonly concurrency?: number;
}

export interface InstrumentWorkshopProgress {
  readonly completed: number;
  readonly total: number;
  readonly message: string;
}

export interface GeneratedWorkshopInstrument {
  readonly instrument: InstrumentPackage;
  readonly assets: readonly AudioSampleAsset[];
}

/**
 * Provider-neutral orchestration for the three currently supported AI instrument
 * families. The existing family generators retain responsibility for their
 * sampling plans; this layer gives the UI one consistent entry point and
 * progress contract.
 */
export async function generateWorkshopInstrument(
  provider: AudioGenerationProvider,
  store: AudioAssetStore,
  options: InstrumentWorkshopOptions,
  onProgress?: (progress: InstrumentWorkshopProgress) => void,
  signal?: AbortSignal,
): Promise<GeneratedWorkshopInstrument> {
  const name = options.name.trim();
  const prompt = options.prompt.trim();
  if (!name || name.length > 120) throw new Error('Instrument name must contain 1–120 characters.');
  if (!prompt || prompt.length > 2000) throw new Error('Instrument prompt must contain 1–2000 characters.');
  if (options.family === 'keyboard') {
    const generated = await generateKeyboardInstrument(provider, store, {
      id: options.id, name, prompt,
      durationSeconds: options.durationSeconds,
      velocityLayers: options.velocityLayers,
      attackVariations: options.attackVariations,
    }, progress => onProgress?.({ completed: progress.completed, total: progress.total, message: progress.message }), signal);
    return generated;
  }
  if (options.family === 'fretted') {
    const generated = await generateFrettedInstrument(provider, store, {
      id: options.id, name, prompt,
      durationSeconds: options.durationSeconds,
      velocityLayers: options.velocityLayers,
      attackVariations: options.attackVariations,
    }, progress => onProgress?.({ completed: progress.completed, total: progress.total, message: progress.message }), signal);
    return generated;
  }
  const generated = await generateDrumKit(provider, store, {
    id: options.id, kitName: name, stylePrompt: prompt,
    durationSeconds: options.durationSeconds,
    velocityLayers: options.velocityLayers,
    roundRobinTakes: options.roundRobinTakes,
    concurrency: options.concurrency ?? 2,
    pads: DEFAULT_DRUM_PADS,
  }, progress => onProgress?.({
    completed: progress.completedPads,
    total: progress.totalPads,
    message: progress.message,
  }), signal);
  return { instrument: generated.instrument, assets: generated.generatedAssets };
}
