export interface GuitarGesturePoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type GuitarSpatialGesture =
  | { readonly type: 'strum'; readonly direction: 'down' | 'up'; readonly velocity: number }
  | { readonly type: 'pluck'; readonly stringIndex: number; readonly velocity: number };

export const GUITAR_STRUM_MIN_DISTANCE = 0.028;
export const GUITAR_PLUCK_MIN_DISTANCE = 0.02;
export const GUITAR_GESTURE_MAX_ELAPSED = 0.25;
export const GUITAR_STRING_SPACING = 0.018;
export const GUITAR_GESTURE_REARM_DISTANCE = 0.012;

function gestureVelocity(distance: number, elapsed: number): number {
  const speed = distance / elapsed;
  return Math.min(1, Math.max(0.08, speed / 1.35));
}

/**
 * Converts two tracked fingertip samples into a single guitar gesture.
 * Kept independent of XR/Three.js so thresholds and velocity response can be
 * tested with deterministic tracking samples.
 */
export function detectGuitarSpatialGesture(
  previous: GuitarGesturePoint,
  current: GuitarGesturePoint,
  elapsed: number,
): GuitarSpatialGesture | undefined {
  if (!Number.isFinite(elapsed) || elapsed <= 0 || elapsed > GUITAR_GESTURE_MAX_ELAPSED) return undefined;

  const dx = current.x - previous.x;
  const dy = current.y - previous.y;
  const dz = current.z - previous.z;
  const distance = Math.hypot(dx, dy, dz);
  if (distance <= 0) return undefined;

  if (
    Math.abs(dx) >= GUITAR_STRUM_MIN_DISTANCE &&
    Math.abs(dx) > Math.abs(dy) * 0.65 &&
    Math.abs(dx) > Math.abs(dz) * 0.65
  ) {
    return {
      type: 'strum',
      direction: dx >= 0 ? 'down' : 'up',
      velocity: gestureVelocity(Math.abs(dx), elapsed),
    };
  }

  if (
    Math.abs(dz) >= GUITAR_PLUCK_MIN_DISTANCE &&
    Math.abs(dx) < 0.02 &&
    Math.abs(dy) < 0.08 &&
    current.y > -0.12 &&
    current.y < 0.79
  ) {
    const stringIndex = Math.max(0, Math.min(5, Math.round(current.x / GUITAR_STRING_SPACING + 2.5)));
    const stringX = (stringIndex - 2.5) * GUITAR_STRING_SPACING;
    if (Math.abs(current.x - stringX) <= 0.012) {
      return {
        type: 'pluck',
        stringIndex,
        velocity: gestureVelocity(Math.abs(dz), elapsed),
      };
    }
  }

  return undefined;
}


/**
 * Accumulates tracked movement from a short-lived gesture origin. Comparing
 * only adjacent XR frames misses deliberate strums because per-frame motion
 * is often smaller than the gesture threshold.
 */
export class GuitarSpatialGestureTracker {
  private origin?: GuitarGesturePoint;
  private originTime = 0;
  private awaitingReturn?: { readonly endpoint: GuitarGesturePoint; readonly direction: GuitarGesturePoint };

  update(current: GuitarGesturePoint, timeSeconds: number): GuitarSpatialGesture | undefined {
    if (
      !Number.isFinite(current.x) || !Number.isFinite(current.y) ||
      !Number.isFinite(current.z) || !Number.isFinite(timeSeconds)
    ) {
      this.reset();
      return undefined;
    }

    if (this.awaitingReturn) {
      const { endpoint, direction } = this.awaitingReturn;
      const returnedDistance =
        (current.x - endpoint.x) * direction.x +
        (current.y - endpoint.y) * direction.y +
        (current.z - endpoint.z) * direction.z;
      if (returnedDistance <= -GUITAR_GESTURE_REARM_DISTANCE) {
        this.awaitingReturn = undefined;
        this.origin = { x: current.x, y: current.y, z: current.z };
        this.originTime = timeSeconds;
      }
      return undefined;
    }

    if (!this.origin) {
      this.origin = { x: current.x, y: current.y, z: current.z };
      this.originTime = timeSeconds;
      return undefined;
    }

    const elapsed = timeSeconds - this.originTime;
    if (elapsed <= 0 || elapsed > GUITAR_GESTURE_MAX_ELAPSED) {
      this.origin = { x: current.x, y: current.y, z: current.z };
      this.originTime = timeSeconds;
      return undefined;
    }

    const gesture = detectGuitarSpatialGesture(this.origin, current, elapsed);
    if (gesture) {
      const dx = current.x - this.origin.x;
      const dy = current.y - this.origin.y;
      const dz = current.z - this.origin.z;
      const distance = Math.hypot(dx, dy, dz);
      this.awaitingReturn = {
        endpoint: { x: current.x, y: current.y, z: current.z },
        direction: { x: dx / distance, y: dy / distance, z: dz / distance },
      };
      this.origin = undefined;
      this.originTime = 0;
    }
    return gesture;
  }

  reset(): void {
    this.origin = undefined;
    this.originTime = 0;
    this.awaitingReturn = undefined;
  }
}
