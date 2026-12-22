export const INSTRUMENT_CONTACT_HYSTERESIS = 0.008;

export type InstrumentContactShape =
  | { readonly type: 'key'; readonly halfExtents: readonly [number, number, number] }
  | { readonly type: 'pad'; readonly radius: number; readonly minY: number; readonly maxY: number };

/**
 * Keeps an already-active fingertip contact stable through small XR tracking
 * fluctuations. New contacts still use the exact authored hit region.
 */
export function isInstrumentContact(
  x: number,
  y: number,
  z: number,
  shape: InstrumentContactShape,
  retainActiveContact = false,
): boolean {
  if (![x, y, z].every(Number.isFinite)) return false;
  const margin = retainActiveContact ? INSTRUMENT_CONTACT_HYSTERESIS : 0;

  if (shape.type === 'key') {
    const [halfX, halfY, halfZ] = shape.halfExtents;
    return Math.abs(x) <= halfX + margin &&
      Math.abs(y) <= halfY + margin &&
      Math.abs(z) <= halfZ + margin;
  }

  const radius = shape.radius + margin;
  return x * x + z * z <= radius * radius &&
    y >= shape.minY - margin &&
    y <= shape.maxY + margin;
}
