import type { AudioGenerationProvider, AudioGenerationProgress } from '../ai/AudioGenerationProvider.js';
import type { AudioAssetStore, AudioSampleAsset } from './AudioAssetStore.js';
import type { DrumPadDefinition } from './DrumKitPreset.js';
import { DEFAULT_DRUM_PADS, createDrumKitGenerationPlan } from './DrumKitPreset.js';
import { assembleDrumKitPackage, type AssembledDrumKit } from './DrumKitPackage.js';

export interface DrumKitGenerationOptions {
  readonly id: string;
  readonly kitName: string;
  readonly stylePrompt: string;
  readonly durationSeconds?: number;
  readonly pads?: readonly DrumPadDefinition[];
  /** Limit simultaneous provider requests to avoid account concurrency/rate limits. */
  readonly concurrency?: number;
  readonly velocityLayers?: number;
  readonly roundRobinTakes?: number;
}

export interface DrumKitGenerationProgress {
  readonly phase: 'generating' | 'saving' | 'assembling';
  readonly completedPads: number;
  readonly totalPads: number;
  readonly currentPadId?: string;
  readonly currentPadLabel?: string;
  readonly providerProgress?: AudioGenerationProgress;
  readonly message: string;
}

export interface GeneratedDrumKit extends AssembledDrumKit {
  readonly generatedAssets: readonly AudioSampleAsset[];
}

export type DrumKitProgressListener = (progress: DrumKitGenerationProgress) => void;

function createId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'vw-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

function safeExtension(fileName: string, mimeType: string): string {
  const match = /\.([a-z0-9]{2,5})$/i.exec(fileName);
  if (match) return match[1]!.toLowerCase();
  if (mimeType.includes('wav')) return 'wav';
  if (mimeType.includes('ogg')) return 'ogg';
  if (mimeType.includes('webm')) return 'webm';
  return 'mp3';
}

/**
 * Generates each pad as an independent SFX request, stores its bytes in the
 * normal IndexedDB asset store, then assembles the one-shot InstrumentPackage.
 * If any pad fails, assets written by this run are removed (provider charges
 * already incurred cannot be rolled back).
 */
export async function generateDrumKit(
  provider: AudioGenerationProvider,
  store: AudioAssetStore,
  options: DrumKitGenerationOptions,
  onProgress?: DrumKitProgressListener,
  signal?: AbortSignal,
): Promise<GeneratedDrumKit> {
  const plan = createDrumKitGenerationPlan(
    options.kitName,
    options.stylePrompt,
    options.pads ?? DEFAULT_DRUM_PADS,
    options.velocityLayers ?? 3,
    options.roundRobinTakes ?? 2,
  );
  const concurrency = options.concurrency ?? 2;
  const durationSeconds = options.durationSeconds ?? 2;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) {
    throw new Error('Drum kit generation concurrency must be between 1 and 4.');
  }
  if (!Number.isFinite(durationSeconds) || durationSeconds < 1 || durationSeconds > 30) {
    throw new Error('Drum sample duration must be between 1 and 30 seconds.');
  }
  if (!options.id.trim() || options.id.length > 120) throw new Error('Drum kit ID must contain 1–120 characters.');
  if (signal?.aborted) {
    const error = new Error('Drum kit generation was cancelled.');
    error.name = 'AbortError';
    throw error;
  }

  const assets: AudioSampleAsset[] = [];
  const assignments: { padId: string; assetId: string; lowVelocity: number; highVelocity: number; roundRobinGroup: string }[] = [];
  let nextIndex = 0;
  let completed = 0;
  let failure: unknown;

  const worker = async (): Promise<void> => {
    while (failure === undefined) {
      if (signal?.aborted) {
        const error = new Error('Drum kit generation was cancelled.');
        error.name = 'AbortError';
        failure = error;
        return;
      }
      const index = nextIndex++;
      if (index >= plan.pads.length) return;
      const pad = plan.pads[index]!;
      try {
        onProgress?.({
          phase: 'generating',
          completedPads: completed,
          totalPads: plan.pads.length,
          currentPadId: pad.padId,
          currentPadLabel: pad.label,
          message: 'Generating ' + pad.label,
        });
        const generated = await provider.generateSample(
          { prompt: pad.prompt, durationSeconds },
          providerProgress => onProgress?.({
            phase: 'generating',
            completedPads: completed,
            totalPads: plan.pads.length,
            currentPadId: pad.padId,
            currentPadLabel: pad.label,
            providerProgress,
            message: 'Generating ' + pad.label,
          }),
          signal,
        );
        if (!generated.data.byteLength) throw new Error('Provider returned an empty sample for ' + pad.label + '.');
        if (!generated.mimeType.toLowerCase().startsWith('audio/')) {
          throw new Error('Provider returned a non-audio file for ' + pad.label + '.');
        }
        const assetId = createId();
        const now = new Date().toISOString();
        const asset: AudioSampleAsset = {
          id: assetId,
          name: plan.kitName + ' - ' + pad.label + '.' + safeExtension(generated.fileName, generated.mimeType),
          mimeType: generated.mimeType,
          data: generated.data.slice(0),
          updatedAt: now,
          origin: {
            kind: 'ai-generated',
            providerId: generated.providerId || provider.id,
            jobId: generated.jobId,
            prompt: pad.prompt,
            createdAt: now,
          },
        };
        onProgress?.({
          phase: 'saving',
          completedPads: completed,
          totalPads: plan.pads.length,
          currentPadId: pad.padId,
          currentPadLabel: pad.label,
          message: 'Saving ' + pad.label,
        });
        await store.save(asset);
        assets.push(asset);
        assignments.push({ padId: pad.padId, assetId, lowVelocity: pad.lowVelocity, highVelocity: pad.highVelocity, roundRobinGroup: pad.roundRobinGroup });
        completed += 1;
        onProgress?.({
          phase: 'generating',
          completedPads: completed,
          totalPads: plan.pads.length,
          currentPadId: pad.padId,
          currentPadLabel: pad.label,
          message: 'Generated ' + completed + ' of ' + plan.pads.length + ' drum samples',
        });
      } catch (error) {
        if (failure === undefined) failure = error;
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, plan.pads.length) }, () => worker()));
  if (failure !== undefined) {
    await Promise.allSettled(assets.map(asset => store.delete(asset.id)));
    throw failure;
  }

  onProgress?.({
    phase: 'assembling',
    completedPads: completed,
    totalPads: plan.pads.length,
    message: 'Assembling playable drum kit',
  });
  const assembled = await assembleDrumKitPackage(store, {
    id: options.id,
    kitName: plan.kitName,
    stylePrompt: plan.stylePrompt,
    assets: assignments,
    generator: provider.id,
    pads: options.pads ?? DEFAULT_DRUM_PADS,
    velocityLayers: options.velocityLayers ?? 3,
    roundRobinTakes: options.roundRobinTakes ?? 2,
  });
  return { ...assembled, generatedAssets: assets };
}
