import { clamp } from './events.js';

/**
 * Harder guitar plucks contain more upper-frequency energy. Use velocity to
 * open a gentle low-pass filter, while leaving the recorded sample's character
 * and pitch intact.
 */
export function frettedVelocityToCutoff(velocity: number): number {
  const normalized = clamp(Number.isFinite(velocity) ? velocity : 0, 0, 1);
  return 1400 + 10600 * normalized ** 1.65;
}
