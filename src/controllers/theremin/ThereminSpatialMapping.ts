export interface ThereminPoint3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface ThereminVolumeDimensions {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

export interface NormalizedThereminPoint {
  /** 0 is the left edge; 1 is the right edge. */
  readonly x: number;
  /** 0 is the bottom edge; 1 is the top edge. */
  readonly y: number;
}

export const DEFAULT_THEREMIN_VOLUME: ThereminVolumeDimensions = {
  width: 0.72,
  height: 0.48,
  depth: 0.24,
};

/** Extra physical margin while already engaged, preventing edge jitter from dropping control. */
export const THEREMIN_RELEASE_MARGIN = 0.025;

/**
 * Converts a point in local volume coordinates to normalized controller
 * coordinates. Points outside the finite volume return null, allowing the
 * interaction to disengage instead of silently clamping at its edges.
 */
export function normalizeThereminPoint(
  point: ThereminPoint3,
  dimensions: ThereminVolumeDimensions = DEFAULT_THEREMIN_VOLUME,
  wasActive = false,
  releaseMargin = THEREMIN_RELEASE_MARGIN,
): NormalizedThereminPoint | null {
  if (
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y) ||
    !Number.isFinite(point.z) ||
    dimensions.width <= 0 ||
    dimensions.height <= 0 ||
    dimensions.depth <= 0
  ) {
    return null;
  }

  const halfWidth = dimensions.width / 2;
  const halfHeight = dimensions.height / 2;
  const halfDepth = dimensions.depth / 2;

  if (!Number.isFinite(releaseMargin) || releaseMargin < 0) return null;
  const margin = wasActive ? releaseMargin : 0;
  if (
    point.x < -halfWidth - margin ||
    point.x > halfWidth + margin ||
    point.y < -halfHeight - margin ||
    point.y > halfHeight + margin ||
    point.z < -halfDepth - margin ||
    point.z > halfDepth + margin
  ) {
    return null;
  }

  // While engaged, hold the control at its nearest edge until the hand has
  // moved beyond the release margin. This avoids abrupt note/modulation drops.
  return {
    x: Math.max(0, Math.min(1, (point.x + halfWidth) / dimensions.width)),
    y: Math.max(0, Math.min(1, (point.y + halfHeight) / dimensions.height)),
  };
}

/** Time-based low-pass filter for XR hand tracking, independent of frame rate. */
export function smoothThereminPoint(
  previous: NormalizedThereminPoint,
  target: NormalizedThereminPoint,
  deltaSeconds: number,
  timeConstantSeconds = 0.035,
): NormalizedThereminPoint {
  if (![previous.x, previous.y, target.x, target.y, deltaSeconds, timeConstantSeconds].every(Number.isFinite) ||
      deltaSeconds <= 0 || timeConstantSeconds <= 0) return previous;
  const amount = 1 - Math.exp(-deltaSeconds / timeConstantSeconds);
  return {
    x: previous.x + (target.x - previous.x) * amount,
    y: previous.y + (target.y - previous.y) * amount,
  };
}
