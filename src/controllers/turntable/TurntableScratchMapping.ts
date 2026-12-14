export interface TurntableScratchPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const TURNTABLE_SCRATCH_RADIUS = 0.3;
export const TURNTABLE_SCRATCH_MIN_HEIGHT = 0.08;
export const TURNTABLE_SCRATCH_MAX_HEIGHT = 0.22;

/** Map a fingertip on the circular record surface to its left-to-right platter position. */
export function normalizeTurntableScratchPoint(point: TurntableScratchPoint): number | null {
  if (![point.x, point.y, point.z].every(Number.isFinite)) return null;
  if (point.y < TURNTABLE_SCRATCH_MIN_HEIGHT || point.y > TURNTABLE_SCRATCH_MAX_HEIGHT) return null;
  if (point.x * point.x + point.z * point.z > TURNTABLE_SCRATCH_RADIUS * TURNTABLE_SCRATCH_RADIUS) return null;
  return Math.max(0, Math.min(1, (point.x + TURNTABLE_SCRATCH_RADIUS) / (2 * TURNTABLE_SCRATCH_RADIUS)));
}

/** Separate pinch engage/release thresholds prevent tracking jitter toggling scratch mode. */
export function resolveTurntablePinch(
  distance: number,
  wasPinching: boolean,
  engageDistance = 0.035,
  releaseDistance = 0.05,
): boolean {
  if (!Number.isFinite(distance) || distance < 0 || engageDistance < 0 || releaseDistance < engageDistance) {
    return false;
  }
  return wasPinching ? distance < releaseDistance : distance < engageDistance;
}
