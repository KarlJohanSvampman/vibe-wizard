import { describe, expect, it } from 'vitest';
import { createEditableDrumClip } from './AIGeneratedBeat.js';

describe('createEditableDrumClip', () => {
  it('converts detected audio transients into paired editable drum events', () => {
    const sampleRate = 16000;
    const pcm = new Float32Array(sampleRate * 2);
    for (const at of [0.2, 0.7, 1.3]) {
      const start = Math.floor(at * sampleRate);
      for (let i = 0; i < 180; i += 1) {
        const envelope = Math.exp(-i / 35);
        pcm[start + i] = Math.sin(i * 0.7) * envelope * 0.8;
      }
    }
    const result = createEditableDrumClip({
      id: 'ai-beat', sourceId: 'drum-track', bpm: 120,
      durationSeconds: 2, sampleRate, pcm,
    });
    expect(result.hitCount).toBe(3);
    expect(result.clip.events.filter(item => item.event.kind === 'note-on')).toHaveLength(3);
    expect(result.clip.events.filter(item => item.event.kind === 'note-off')).toHaveLength(3);
    expect(result.clip.events.every(item => item.event.sourceId === 'drum-track')).toBe(true);
    expect(result.clip.events.filter(item => item.event.kind === 'note-on').map(item => item.offsetSeconds))
      .toEqual(expect.arrayContaining([expect.closeTo(0.2, 1), expect.closeTo(0.7, 1), expect.closeTo(1.3, 1)]));
  });

  it('quantizes detected hits to the selected musical subdivision', () => {
    const sampleRate = 16000;
    const pcm = new Float32Array(sampleRate * 2);
    for (const at of [0.2, 0.7, 1.3]) {
      const start = Math.floor(at * sampleRate);
      for (let i = 0; i < 180; i += 1) {
        pcm[start + i] = Math.sin(i * 0.7) * Math.exp(-i / 35) * 0.8;
      }
    }
    const result = createEditableDrumClip({
      id: 'quantized-beat', sourceId: 'drums', bpm: 120,
      durationSeconds: 2, sampleRate, pcm, quantize: 'sixteenth',
    });
    const onsets = result.clip.events
      .filter(item => item.event.kind === 'note-on')
      .map(item => item.offsetSeconds);
    expect(onsets).toEqual([0.25, 0.75, 1.25]);
  });

  it('rejects unsupported quantization grids', () => {
    expect(() => createEditableDrumClip({
      id: 'bad-grid', sourceId: 'drums', bpm: 120, durationSeconds: 2,
      sampleRate: 16000, pcm: new Float32Array(32000), quantize: 'triplet' as never,
    })).toThrow(/quantization grid/);
  });

  it('rejects silence and invalid loop durations', () => {
    expect(() => createEditableDrumClip({
      id: 'silent', sourceId: 'drums', bpm: 120, durationSeconds: 2,
      sampleRate: 16000, pcm: new Float32Array(32000),
    })).toThrow(/No clear drum hits/);
    expect(() => createEditableDrumClip({
      id: 'bad', sourceId: 'drums', bpm: 120, durationSeconds: 31,
      sampleRate: 16000, pcm: new Float32Array(32000),
    })).toThrow(/30 seconds/);
  });
});
