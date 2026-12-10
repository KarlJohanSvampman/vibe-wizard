/**
 * Finds a stable, reasonably loud sustain loop in decoded audio.
 * Returns undefined for transient/decaying material rather than forcing a bad loop.
 */
export interface SustainLoopPoints { readonly startSeconds: number; readonly endSeconds: number; }

export function detectSustainLoop(
  channel: Float32Array,
  sampleRate: number,
): SustainLoopPoints | undefined {
  if (sampleRate <= 0 || channel.length < sampleRate) return undefined;
  const duration = channel.length / sampleRate;
  const windowSize = Math.max(32, Math.floor(sampleRate * 0.015));
  const minLoop = Math.floor(sampleRate * 0.25);
  const maxLoop = Math.floor(sampleRate * Math.min(1.2, duration * 0.45));
  const step = Math.max(1, Math.floor(sampleRate * 0.04));
  let best: { start: number; end: number; score: number } | undefined;

  const rms = (start: number): number => {
    let energy = 0;
    for (let i = 0; i < windowSize; i += 4) energy += channel[start + i]! ** 2;
    return Math.sqrt(energy / Math.ceil(windowSize / 4));
  };
  const similarity = (start: number, end: number): number => {
    let error = 0, energy = 0, count = 0;
    for (let i = 0; i < windowSize; i += 4) {
      const a = channel[start + i]!, b = channel[end + i]!;
      error += (a - b) ** 2;
      energy += a * a + b * b;
      count += 1;
    }
    return error / Math.max(1e-8, energy / count);
  };

  const firstStart = Math.floor(duration * 0.25 * sampleRate);
  const lastStart = Math.floor(duration * 0.72 * sampleRate);
  const lastEnd = Math.min(channel.length - windowSize - 1, Math.floor(duration * 0.94 * sampleRate));
  for (let start = firstStart; start <= lastStart; start += step) {
    if (rms(start) < 0.008) continue;
    const minEnd = start + minLoop;
    const maxEnd = Math.min(lastEnd, start + maxLoop);
    for (let end = minEnd; end <= maxEnd; end += step) {
      if (rms(end) < 0.008) continue;
      const score = similarity(start, end);
      if (!best || score < best.score) best = { start, end, score };
    }
  }
  if (!best || best.score > 0.22) return undefined;

  // Snap both boundaries to nearby zero crossings to reduce discontinuities.
  const zeroCrossing = (index: number): number => {
    const radius = Math.floor(sampleRate * 0.008);
    let selected = index, magnitude = Infinity;
    for (let i = Math.max(1, index - radius); i <= Math.min(channel.length - 1, index + radius); i += 1) {
      if (channel[i - 1]! <= 0 && channel[i]! >= 0) {
        const value = Math.abs(channel[i - 1]!) + Math.abs(channel[i]!);
        if (value < magnitude) { magnitude = value; selected = i; }
      }
    }
    return selected;
  };
  const start = zeroCrossing(best.start);
  const end = zeroCrossing(best.end);
  if (end - start < minLoop) return undefined;
  return { startSeconds: start / sampleRate, endSeconds: end / sampleRate };
}
