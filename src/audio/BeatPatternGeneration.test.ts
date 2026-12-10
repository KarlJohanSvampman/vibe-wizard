import { describe, expect, it } from 'vitest';
import { generateBeatPattern } from './BeatPatternGeneration.js';

describe('generateBeatPattern', () => {
  it('creates a deterministic editable clip with paired note events', () => {
    const options = { id: 'beat-1', sourceId: 'drums-1', bpm: 120, bars: 2, style: 'house' as const, seed: 42 };
    const first = generateBeatPattern(options);
    const second = generateBeatPattern(options);
    expect(first).toEqual(second);
    expect(first.clip.durationSeconds).toBe(4);
    expect(first.steps.some(step => step.pitch === 36)).toBe(true);
    expect(first.steps.some(step => step.pitch === 42)).toBe(true);
    expect(first.clip.events.filter(item => item.event.kind === 'note-on')).toHaveLength(first.steps.length);
    expect(first.clip.events.filter(item => item.event.kind === 'note-off')).toHaveLength(first.steps.length);
    expect(first.clip.events.every(item => item.event.sourceId === 'drums-1')).toBe(true);
  });

  it('supports sparse grooves and bounded swing', () => {
    const result = generateBeatPattern({
      id: 'beat-sparse', sourceId: 'drums', bpm: 100, bars: 1,
      style: 'hip-hop', complexity: 0, swing: 0.6, seed: 7,
    });
    expect(result.clip.durationSeconds).toBeCloseTo(2.4);
    expect(result.steps.length).toBeLessThan(16);
    expect(result.steps.every(step => step.velocity >= 0.2 && step.velocity <= 1)).toBe(true);
  });

  it('rejects invalid tempo, bar count and swing', () => {
    expect(() => generateBeatPattern({ id: 'a', sourceId: 'b', bpm: 10 })).toThrow(/tempo/);
    expect(() => generateBeatPattern({ id: 'a', sourceId: 'b', bpm: 120, bars: 0 })).toThrow(/bars/);
    expect(() => generateBeatPattern({ id: 'a', sourceId: 'b', bpm: 120, swing: 0.8 })).toThrow(/Swing/);
  });
});
