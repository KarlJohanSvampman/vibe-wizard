import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from './AudioEngine.js';
import type { AudioRuntime } from './AudioRuntime.js';

function parameter(initial = 0) {
  return {
    value: initial,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  };
}

function node() {
  return { connect: vi.fn(), disconnect: vi.fn() };
}

function createHarness() {
  const sources: Array<ReturnType<typeof node> & {
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    frequency: ReturnType<typeof parameter>;
    detune: ReturnType<typeof parameter>;
    onended: (() => void) | null;
    type: string;
  }> = [];
  const gains: Array<ReturnType<typeof node> & { gain: ReturnType<typeof parameter> }> = [];
  const context = {
    state: 'running',
    currentTime: 10,
    destination: node(),
    createGain: vi.fn(() => {
      const gain = Object.assign(node(), { gain: parameter() });
      gains.push(gain);
      return gain;
    }),
    createBiquadFilter: vi.fn(() => Object.assign(node(), {
      type: 'lowpass',
      frequency: parameter(),
      Q: parameter(),
    })),
    createOscillator: vi.fn(() => {
      const source = Object.assign(node(), {
        start: vi.fn(),
        stop: vi.fn(),
        frequency: parameter(),
        detune: parameter(),
        onended: null as (() => void) | null,
        type: 'sine',
      });
      sources.push(source);
      return source;
    }),
  };
  const runtime = {
    prepareContext: () => context,
    requireContext: () => context,
    start: vi.fn(async () => undefined),
    get context() { return context; },
    get currentTime() { return context.currentTime; },
    get isRunning() { return true; },
    toAudioTime: (timestamp: number) => Math.max(context.currentTime, timestamp),
    dispose: vi.fn(async () => undefined),
  } as unknown as AudioRuntime;
  return { context, runtime, sources, gains };
}

describe('AudioEngine voice lifecycle', () => {
  beforeEach(() => {
    vi.stubGlobal('performance', { now: () => 10_000 });
  });

  it('keeps equal note IDs from different sources independent', async () => {
    const h = createHarness();
    const engine = new AudioEngine('synth-a', h.runtime);
    await engine.start();

    engine.noteOn({ kind: 'note-on', sourceId: 'keyboard', noteId: '60', pitch: 60, velocity: 1, timestamp: 10 });
    engine.noteOn({ kind: 'note-on', sourceId: 'sequencer', noteId: '60', pitch: 60, velocity: 1, timestamp: 10 });

    expect(engine.activeVoiceCount).toBe(2);
    engine.noteOff({ kind: 'note-off', sourceId: 'keyboard', noteId: '60', timestamp: 10.1 });
    expect(h.sources[0]!.stop).toHaveBeenCalled();
    expect(h.sources[1]!.stop).not.toHaveBeenCalled();
    await engine.dispose();
  });

  it('retriggering the same source and note immediately retires the previous voice', async () => {
    const h = createHarness();
    const engine = new AudioEngine('synth-b', h.runtime);
    await engine.start();

    const event = { kind: 'note-on' as const, sourceId: 'keyboard', noteId: 'C4', pitch: 60, velocity: 0.8, timestamp: 10 };
    engine.noteOn(event);
    engine.noteOn({ ...event, timestamp: 10.01 });

    expect(engine.activeVoiceCount).toBe(1);
    expect(h.sources[0]!.stop).toHaveBeenCalledOnce();
    expect(h.sources[0]!.disconnect).toHaveBeenCalledOnce();
    expect(h.sources[1]!.start).toHaveBeenCalledOnce();
    await engine.dispose();
  });

  it('steals a voice at the configured polyphony ceiling', async () => {
    const h = createHarness();
    const engine = new AudioEngine('synth-c', h.runtime);
    await engine.start();
    engine.setMaxPolyphony(2);

    for (const noteId of ['one', 'two', 'three']) {
      engine.noteOn({ kind: 'note-on', sourceId: 'test', noteId, pitch: 60, velocity: 0.7, timestamp: 10 });
    }

    expect(engine.activeVoiceCount).toBe(2);
    expect(h.sources[0]!.stop).toHaveBeenCalledOnce();
    expect(h.sources[2]!.start).toHaveBeenCalledOnce();
    await engine.dispose();
  });

  it('panic immediately stops and disconnects every voice', async () => {
    const h = createHarness();
    const engine = new AudioEngine('synth-d', h.runtime);
    await engine.start();
    engine.noteOn({ kind: 'note-on', sourceId: 'live', noteId: 'a', pitch: 60, velocity: 1, timestamp: 10 });
    engine.noteOn({ kind: 'note-on', sourceId: 'live', noteId: 'b', pitch: 62, velocity: 1, timestamp: 10 });

    engine.panic();

    expect(engine.activeVoiceCount).toBe(0);
    for (const source of h.sources) {
      expect(source.stop).toHaveBeenCalledOnce();
      expect(source.disconnect).toHaveBeenCalledOnce();
    }
    await engine.dispose();
  });

  it('disposal panics voices and disposes only an owned runtime', async () => {
    const h = createHarness();
    const engine = new AudioEngine('synth-e', h.runtime);
    await engine.start();
    engine.noteOn({ kind: 'note-on', sourceId: 'live', noteId: 'a', pitch: 60, velocity: 1, timestamp: 10 });

    await engine.dispose();
    await engine.dispose();

    expect(engine.activeVoiceCount).toBe(0);
    expect(h.sources[0]!.stop).toHaveBeenCalledOnce();
    expect(h.runtime.dispose).not.toHaveBeenCalled();
    expect(() => engine.noteOn({ kind: 'note-on', sourceId: 'live', noteId: 'b', pitch: 62, velocity: 1, timestamp: 10 })).toThrow();
  });
  
  it('reclaims completed voices and disconnects their graph nodes', async () => {
    const h = createHarness();
    const engine = new AudioEngine('synth-cleanup', h.runtime);
    await engine.start();
    engine.noteOn({ kind: 'note-on', sourceId: 'live', noteId: 'ended', pitch: 60, velocity: 1, timestamp: 10 });

    expect(engine.activeVoiceCount).toBe(1);
    h.sources[0]!.onended?.();

    expect(engine.activeVoiceCount).toBe(0);
    expect(h.sources[0]!.disconnect).toHaveBeenCalledOnce();
    expect(h.gains[1]!.disconnect).toHaveBeenCalledOnce();
    await engine.dispose();
  });

  it('applies a configurable instrument ADSR and releases from its current level', async () => {
    const h = createHarness();
    const engine = new AudioEngine('custom-envelope', h.runtime, 'synth');
    await engine.start();
    engine.setInstrumentEnvelope({ attackSeconds: 0.2, decaySeconds: 0.4, sustainLevel: 0.25, releaseSeconds: 0.6 });
    engine.noteOn({ kind: 'note-on', sourceId: 'keyboard', noteId: 'held', pitch: 60, velocity: 0.8, timestamp: 10 });

    const envelope = h.gains[1]!.gain;
    expect(envelope.linearRampToValueAtTime).toHaveBeenCalledWith(0.8, 10.2);
    expect(envelope.linearRampToValueAtTime).toHaveBeenCalledWith(0.2, 10.6);
    engine.noteOff({ kind: 'note-off', sourceId: 'keyboard', noteId: 'held', timestamp: 11 });
    expect(envelope.setValueAtTime).toHaveBeenLastCalledWith(0.2, 11);
    expect(envelope.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.0001, 11.6);
    await engine.dispose();
  });

  it('rejects invalid instrument ADSR settings', async () => {
    const h = createHarness();
    const engine = new AudioEngine('invalid-envelope', h.runtime, 'synth');
    await engine.start();
    expect(() => engine.setInstrumentEnvelope({ attackSeconds: 0, decaySeconds: 0.2, sustainLevel: 0.5, releaseSeconds: 0.3 })).toThrow();
    await engine.dispose();
  });

  it('loads sampler key zones and selects the nearest root inside its key range', async () => {
    const h = createHarness(); const decoded = [{ duration: 1 }, { duration: 2 }, { duration: 3 }] as unknown as AudioBuffer[]; let decodeIndex = 0;
    (h.context as unknown as { decodeAudioData: (data: ArrayBuffer) => Promise<AudioBuffer> }).decodeAudioData = vi.fn(async () => decoded[decodeIndex++]!);
    const bufferSources: Array<{ buffer: AudioBuffer | null; playbackRate: ReturnType<typeof parameter>; loop: boolean; loopStart: number; loopEnd: number; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; onended: (() => void) | null }> = [];
    (h.context as unknown as { createBufferSource: () => unknown }).createBufferSource = vi.fn(() => { const source = { buffer: null, playbackRate: parameter(1), loop: false, loopStart: 0, loopEnd: 0, ...node(), start: vi.fn(), stop: vi.fn(), onended: null as (() => void) | null }; bufferSources.push(source); return source; });
    const engine = new AudioEngine('multisample-sampler', h.runtime, 'sampler'); await engine.start();
    await engine.loadSamplerSamples([{ rootNote: 48, lowNote: 36, highNote: 59, data: new ArrayBuffer(1) }, { rootNote: 72, lowNote: 60, highNote: 95, lowVelocity: 1, highVelocity: 63, data: new ArrayBuffer(1) }, { rootNote: 72, lowNote: 60, highNote: 95, lowVelocity: 64, highVelocity: 127, data: new ArrayBuffer(1) }]);
    expect(engine.hasSample).toBe(true); engine.noteOn({ kind: 'note-on', sourceId: 'keyboard', noteId: 'C4', pitch: 65, velocity: 0.8, timestamp: 10 });
    expect(bufferSources).toHaveLength(1); expect(bufferSources[0]!.buffer).toBe(decoded[2]);
    expect(bufferSources[0]!.playbackRate.setValueAtTime.mock.lastCall?.[0]).toBeCloseTo(2 ** ((65 - 72) / 12), 10);
    expect(bufferSources[0]!.start).toHaveBeenCalledOnce(); await engine.dispose();
  });

  it('uses a longer, pitch-sensitive release for piano voices', async () => {
    const h = createHarness();
    const engine = new AudioEngine('piano-release', h.runtime, 'piano');
    await engine.start();
    engine.noteOn({ kind: 'note-on', sourceId: 'keyboard', noteId: 'low', pitch: 36, velocity: 0.8, timestamp: 10 });
    engine.noteOff({ kind: 'note-off', sourceId: 'keyboard', noteId: 'low', timestamp: 10.1 });
    expect(h.gains[1]!.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.0001, 11.33);
    await engine.dispose();
  });

  it('uses a longer, pitch-sensitive release for piano voices (shorter at high pitches)', async () => {
    const h = createHarness();
    const engine = new AudioEngine('piano-high-release', h.runtime, 'piano');
    await engine.start();
    engine.noteOn({ kind: 'note-on', sourceId: 'keyboard', noteId: 'high', pitch: 88, velocity: 0.8, timestamp: 10 });
    engine.noteOff({ kind: 'note-off', sourceId: 'keyboard', noteId: 'high', timestamp: 10.1 });
    expect(h.gains[1]!.gain.linearRampToValueAtTime.mock.lastCall?.[1]).toBeCloseTo(10.55, 8);
    await engine.dispose();
  });

  it('cleans a multi-source piano voice once after every source ends', async () => {
    const h = createHarness();
    const engine = new AudioEngine('piano-cleanup', h.runtime, 'piano');
    await engine.start();
    engine.noteOn({ kind: 'note-on', sourceId: 'keyboard', noteId: 'C4', pitch: 60, velocity: 0.8, timestamp: 10 });

    expect(h.sources).toHaveLength(4);
    h.sources[0]!.onended?.();
    expect(engine.activeVoiceCount).toBe(1);
    expect(h.sources[0]!.disconnect).toHaveBeenCalledOnce();
    expect(h.sources[1]!.disconnect).not.toHaveBeenCalled();

    h.sources.slice(1).forEach(source => source.onended?.());
    expect(engine.activeVoiceCount).toBe(0);
    for (const source of h.sources) expect(source.disconnect).toHaveBeenCalledOnce();
    await engine.dispose();
  });

  it('panic stops autonomous drum one-shots', async () => {
    const h = createHarness();
    const engine = new AudioEngine('drums-panic', h.runtime, 'drums');
    await engine.start();
    engine.noteOn({ kind: 'note-on', sourceId: 'sequencer', noteId: 'kick', pitch: 36, velocity: 1, timestamp: 10 });

    engine.panic();

    expect(engine.activeVoiceCount).toBe(0);
    expect(h.sources[0]!.stop).toHaveBeenCalled();
    expect(h.sources[0]!.disconnect).toHaveBeenCalledOnce();
    await engine.dispose();
  });

  it('schedules sampler attack and decay and releases from the current envelope level', async () => {
    const h = createHarness();
    const engine = new AudioEngine('sampler-adsr', h.runtime, 'sampler');
    await engine.start();
    engine.setSamplerSettings({
      startPosition: 0, endPosition: 1, loopEnabled: false,
      loopStart: 0, loopEnd: 1, rootNote: 60, playbackMode: 'gate',
      attackSeconds: 0.2, decaySeconds: 0.4, sustainLevel: 0.25, releaseSeconds: 0.6,
    });
    engine.noteOn({ kind: 'note-on', sourceId: 'keyboard', noteId: 'held', pitch: 60, velocity: 0.8, timestamp: 10 });

    const envelope = h.gains[1]!.gain;
    expect(envelope.linearRampToValueAtTime).toHaveBeenCalledWith(0.8, 10.2);
    expect(envelope.linearRampToValueAtTime).toHaveBeenCalledWith(0.2, 10.6);

    engine.noteOff({ kind: 'note-off', sourceId: 'keyboard', noteId: 'held', timestamp: 11 });
    expect(envelope.setValueAtTime).toHaveBeenLastCalledWith(0.2, 11);
    expect(envelope.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.0001, 11.6);
    await engine.dispose();
  });

  it('clamps configurable polyphony to the supported range', async () => {
    const h = createHarness();
    const engine = new AudioEngine('synth-bounds', h.runtime);
    await engine.start();

    engine.setMaxPolyphony(0);
    engine.noteOn({ kind: 'note-on', sourceId: 'test', noteId: 'a', pitch: 60, velocity: 1, timestamp: 10 });
    engine.noteOn({ kind: 'note-on', sourceId: 'test', noteId: 'b', pitch: 62, velocity: 1, timestamp: 10 });
    expect(engine.activeVoiceCount).toBe(1);

    engine.setMaxPolyphony(128);
    for (let index = 0; index < 128; index += 1) {
      engine.noteOn({ kind: 'note-on', sourceId: 'test', noteId: String(index), pitch: 60, velocity: 0.5, timestamp: 10 });
    }
    expect(engine.activeVoiceCount).toBe(128);
    await engine.dispose();
  });
});
