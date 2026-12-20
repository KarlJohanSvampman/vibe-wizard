import type { RecordingClip, RecordedEvent } from '../sequencer/Recorder.js';
import { classifyDrumHit, detectDrumHits } from '../ai/DrumHitExtraction.js';

export type DrumQuantization = 'off' | 'quarter' | 'eighth' | 'sixteenth' | 'thirty-second';

export interface EditableDrumClipOptions {
  readonly id: string;
  readonly sourceId: string;
  readonly bpm: number;
  readonly durationSeconds: number;
  readonly sampleRate: number;
  readonly pcm: Float32Array;
  readonly minGapMs?: number;
  /** Snap detected hits to a musical grid. Defaults to off for backwards compatibility. */
  readonly quantize?: DrumQuantization;
}

export interface EditableDrumClipResult {
  readonly clip: RecordingClip;
  readonly hitCount: number;
  readonly classifiedHits: Readonly<Record<'kick' | 'snare' | 'hi-hat' | 'percussion' | 'unknown', number>>;
}

/**
 * Converts an AI-rendered drum loop into editable MIDI-style drum events.
 * The rendered source remains a separate audio asset; this clip is an
 * approximate transcription, and spectral hit labels are heuristic.
 */
export function createEditableDrumClip(options: EditableDrumClipOptions): EditableDrumClipResult {
  if (!options.id.trim() || !options.sourceId.trim()) throw new Error('Clip and source IDs are required.');
  if (!Number.isFinite(options.bpm) || options.bpm < 20 || options.bpm > 300) throw new Error('Tempo must be between 20 and 300 BPM.');
  if (!Number.isFinite(options.durationSeconds) || options.durationSeconds <= 0 || options.durationSeconds > 30) throw new Error('Loop duration must be greater than 0 and no more than 30 seconds.');
  if (!(options.pcm instanceof Float32Array) || !options.pcm.length) throw new Error('Decoded audio is empty.');
  if (!Number.isFinite(options.sampleRate) || options.sampleRate < 8000 || options.sampleRate > 384000) throw new Error('Invalid decoded sample rate.');

  const quantize = options.quantize ?? 'off';
  const subdivisions: Record<Exclude<DrumQuantization, 'off'>, number> = {
    quarter: 1, eighth: 2, sixteenth: 4, 'thirty-second': 8,
  };
  if (quantize !== 'off' && !(quantize in subdivisions)) throw new Error('Unsupported drum quantization grid.');
  const gridSeconds = quantize === 'off' ? 0 : (60 / options.bpm) / subdivisions[quantize];
  const hits = detectDrumHits(options.pcm, options.sampleRate, { minGapMs: options.minGapMs ?? 65, tailMs: 260, maxHits: 128 });
  if (!hits.length) throw new Error('No clear drum hits were detected. Try a more percussive prompt or generate another loop.');

  const counts = { kick: 0, snare: 0, 'hi-hat': 0, percussion: 0, unknown: 0 };
  const events: RecordedEvent[] = [];
  hits.forEach((hit, index) => {
    const region = options.pcm.slice(hit.startSample, hit.endSample);
    const classification = classifyDrumHit(region, options.sampleRate);
    counts[classification.suggestedType] += 1;
    const pitch = classification.suggestedType === 'kick' ? 36
      : classification.suggestedType === 'snare' ? 38
      : classification.suggestedType === 'hi-hat' ? 42 : 47;
    const detectedOffset = Math.max(0, Math.min(options.durationSeconds, hit.startSample / options.sampleRate));
    const offsetSeconds = gridSeconds > 0
      ? Math.min(Math.round(detectedOffset / gridSeconds) * gridSeconds, Math.max(0, options.durationSeconds - 0.001))
      : detectedOffset;
    const velocity = Math.max(0.2, Math.min(1, 0.45 + hit.strength * 0.55));
    const noteId = 'ai-drum-' + index;
    events.push({
      offsetSeconds,
      event: { kind: 'note-on', sourceId: options.sourceId, noteId, pitch, velocity, timestamp: offsetSeconds },
    });
    events.push({
      offsetSeconds: Math.min(options.durationSeconds, offsetSeconds + 0.12),
      event: { kind: 'note-off', sourceId: options.sourceId, noteId, timestamp: Math.min(options.durationSeconds, offsetSeconds + 0.12) },
    });
  });
  events.sort((a, b) => a.offsetSeconds - b.offsetSeconds || (a.event.kind === 'note-off' ? -1 : 1));
  return {
    clip: { id: options.id, durationSeconds: options.durationSeconds, events },
    hitCount: hits.length,
    classifiedHits: counts,
  };
}
