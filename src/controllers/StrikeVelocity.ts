/** Convert downward fingertip speed (metres/second) into a playable MIDI velocity. */
export const MIN_STRIKE_VELOCITY = 0.18;
export const MAX_STRIKE_SPEED = 1.15;

/**
 * Keep gentle touches audible while giving deliberate fast strikes a wider,
 * more expressive range. The exponent makes the response less jumpy near rest.
 */
export function mapStrikeVelocity(downwardSpeed: number): number {
   if (!Number.isFinite(downwardSpeed)) return MIN_STRIKE_VELOCITY;
  const normalized = Math.max(0, Math.min(1, downwardSpeed / MAX_STRIKE_SPEED));
  return MIN_STRIKE_VELOCITY + (1 - MIN_STRIKE_VELOCITY) * Math.pow(normalized, 0.72);
}
