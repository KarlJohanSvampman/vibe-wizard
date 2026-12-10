import type { RecordingClip, RecordedEvent } from '../sequencer/Recorder.js';

export type BeatStyle = 'hip-hop' | 'house' | 'techno' | 'breakbeat' | 'funk';

export interface BeatGenerationOptions {
  readonly id: string;
  readonly sourceId: string;
  readonly bpm: number;
  readonly bars?: number;
  readonly style?: BeatStyle;
  /** 0 = sparse, 1 = balanced, 2 = busy. */
  readonly complexity?: 0 | 1 | 2;
  /** Swing amount from 0 (straight) to 0.6 (strong shuffle). */
  readonly swing?: number;
  readonly seed?: number;
}

export interface BeatStep {
  readonly step: number;
  readonly pitch: number;
  readonly velocity: number;
  readonly durationSeconds: number;
}

const STYLE_PATTERNS: Record<BeatStyle, {
  kick: readonly number[];
  snare: readonly number[];
  hats: readonly number[];
  extra: readonly number[];
}> = {
  'hip-hop': { kick: [0, 7, 10], snare: [4, 12], hats: [0, 2, 4, 6, 8, 10, 12, 14], extra: [15] },
  house: { kick: [0, 4, 8, 12], snare: [4, 12], hats: [2, 6, 10, 14], extra: [7, 15] },
  techno: { kick: [0, 4, 8, 12], snare: [4, 12], hats: [2, 6, 10, 14], extra: [3, 7, 11, 15] },
  breakbeat: { kick: [0, 6, 10], snare: [4, 12], hats: [0, 2, 4, 6, 8, 10, 12, 14], extra: [3, 11, 15] },
  funk: { kick: [0, 6, 10], snare: [4, 12], hats: [0, 2, 4, 6, 8, 10, 12, 14], extra: [7, 15] },
};

function random(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function assertOptions(options: BeatGenerationOptions): Required<Pick<BeatGenerationOptions, 'bars' | 'style' | 'complexity' | 'swing'>> {
  if (!options.id.trim() || !options.sourceId.trim()) throw new Error('Beat clip and source IDs are required.');
  if (!Number.isFinite(options.bpm) || options.bpm < 20 || options.bpm > 300) throw new Error('Beat tempo must be between 20 and 300 BPM.');
  const bars = options.bars ?? 4;
  const style = options.style ?? 'hip-hop';
  const complexity = options.complexity ?? 1;
  const swing = options.swing ?? 0;
  if (!Number.isInteger(bars) || bars < 1 || bars > 16) throw new Error('Beat length must be between 1 and 16 bars.');
  if (!(style in STYLE_PATTERNS)) throw new Error('Unsupported beat style.');
  if (![0, 1, 2].includes(complexity)) throw new Error('Beat complexity must be 0, 1, or 2.');
  if (!Number.isFinite(swing) || swing < 0 || swing > 0.6) throw new Error('Swing must be between 0 and 0.6.');
  return { bars, style, complexity, swing };
}

/** Creates an editable, MIDI-like drum clip. No audio is flattened or rendered. */
export function generateBeatPattern(options: BeatGenerationOptions): { clip: RecordingClip; steps: readonly BeatStep[] } {
  const { bars, style, complexity, swing } = assertOptions(options);
  const pattern = STYLE_PATTERNS[style];
  const rand = random(options.seed ?? 1);
  const steps: BeatStep[] = [];
  const totalSteps = bars * 16;
  const add = (step: number, pitch: number, baseVelocity: number, durationSeconds = 0.09) => {
    const barStep = step % 16;
    const swung = barStep % 4 === 2 ? swing * 0.5 : 0;
    const velocity = Math.max(0.2, Math.min(1, baseVelocity * (0.88 + rand() * 0.24)));
    steps.push({ step, pitch, velocity, durationSeconds: durationSeconds + swung * 0.01 });
  };

  for (let bar = 0; bar < bars; bar++) {
    const offset = bar * 16;
    for (const step of pattern.kick) {
      if (rand() > (complexity === 0 && step !== 0 ? 0.45 : 0.08)) add(offset + step, 36, step === 0 ? 0.98 : 0.82);
    }
    for (const step of pattern.snare) {
      if (rand() > 0.06) add(offset + step, 38, 0.84);
    }
    for (const step of pattern.hats) {
      const probability = complexity === 0 ? 0.62 : complexity === 1 ? 0.9 : 1;
      if (rand() < probability) add(offset + step, 42, step % 4 === 0 ? 0.62 : 0.42, 0.055);
    }
    if (complexity >= 1) {
      for (const step of pattern.extra) {
        if (rand() < (complexity === 1 ? 0.28 : 0.62)) add(offset + step, style === 'funk' ? 39 : 46, 0.48, 0.12);
      }
    }
    if (complexity === 2 && bar === bars - 1) {
      for (const step of [13, 14, 15]) {
        if (rand() < 0.7) add(offset + step, step === 15 ? 47 : 38, 0.58, 0.1);
      }
    }
  }

  steps.sort((a, b) => a.step - b.step || a.pitch - b.pitch);
  const beatSeconds = 60 / options.bpm;
  const events: RecordedEvent[] = [];
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index]!;
    const straightSeconds = step.step * beatSeconds / 4;
    const barStep = step.step % 16;
    const offsetSeconds = straightSeconds + (barStep % 4 === 2 ? swing * beatSeconds / 8 : 0);
    const noteId = 'beat-' + step.step + '-' + step.pitch + '-' + index;
    events.push({
      offsetSeconds,
      event: { kind: 'note-on', sourceId: options.sourceId, noteId, pitch: step.pitch, velocity: step.velocity, timestamp: offsetSeconds },
    });
    events.push({
      offsetSeconds: offsetSeconds + step.durationSeconds,
      event: { kind: 'note-off', sourceId: options.sourceId, noteId, timestamp: offsetSeconds + step.durationSeconds },
    });
  }
  events.sort((a, b) => a.offsetSeconds - b.offsetSeconds);
  const durationSeconds = bars * 4 * beatSeconds;
  return { clip: { id: options.id, durationSeconds, events }, steps };
}
