import { describe, expect, it } from 'vitest';
import { detectSustainLoop } from './SustainLoop.js';

describe('detectSustainLoop', () => {
  it('finds a repeatable region in a sustained periodic sample', () => {
    const sampleRate = 8000;
    const data = new Float32Array(sampleRate * 5);
    for (let i = sampleRate; i < sampleRate * 4.7; i += 1) {
      data[i] = 0.35 * Math.sin(2 * Math.PI * 220 * i / sampleRate);
    }
    const loop = detectSustainLoop(data, sampleRate);
    expect(loop).toBeDefined();
    expect(loop!.startSeconds).toBeGreaterThanOrEqual(1.2);
    expect(loop!.endSeconds - loop!.startSeconds).toBeGreaterThanOrEqual(0.25);
    expect(loop!.endSeconds).toBeLessThan(4.8);
  });

  it('does not loop silence or a short transient', () => {
    const sampleRate = 8000;
    expect(detectSustainLoop(new Float32Array(sampleRate * 3), sampleRate)).toBeUndefined();
    const transient = new Float32Array(sampleRate * 3);
    transient[100] = 1;
    expect(detectSustainLoop(transient, sampleRate)).toBeUndefined();
  });

  it('rejects audio shorter than one second', () => {
    expect(detectSustainLoop(new Float32Array(4000), 8000)).toBeUndefined();
  });
});
