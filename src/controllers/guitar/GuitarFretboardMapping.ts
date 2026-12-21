/** Pure fretboard coordinate mapping shared by VR interaction and tests. */
export const GUITAR_STRING_SPACING = 0.018;
export const GUITAR_FRET_COUNT = 12;
/** Traditional position inlays, with a doubled marker at the octave. */
export const GUITAR_FRET_MARKERS = [3, 5, 7, 9, 12] as const;
export const GUITAR_FRET_HYSTERESIS = 0.014;
export const GUITAR_STRING_HYSTERESIS = 0.003;
/** Extra depth tolerance while a fretting position is already active. */
export const GUITAR_DEPTH_HYSTERESIS = 0.012;

export function guitarFretCenter(fret: number): number {
  if (!Number.isInteger(fret) || fret < 0 || fret > GUITAR_FRET_COUNT) {
    throw new Error('Fret must be between 0 and ' + GUITAR_FRET_COUNT + '.');
  }
  if (fret === 0) return 0.79;
  return 0.79 - 0.72 * (1 - Math.pow(2, -fret / 12)) / (1 - Math.pow(2, -GUITAR_FRET_COUNT / 12));
}

/** Place each inlay between fret wires rather than on top of a wire. */
export function guitarFretMarkerCenter(fret: number): number {
  if (!(GUITAR_FRET_MARKERS as readonly number[]).includes(fret)) {
    throw new Error('Fret has no position marker.');
  }
  const lowerFret = fret === GUITAR_FRET_COUNT ? fret - 1 : fret;
  const upperFret = fret === GUITAR_FRET_COUNT ? fret : fret + 1;
  return (guitarFretCenter(lowerFret) + guitarFretCenter(upperFret)) / 2;
}

export function resolveGuitarString(x: number, currentString?: number): number | undefined {
  const nearest = Math.max(0, Math.min(5, Math.round(x / GUITAR_STRING_SPACING + 2.5)));
  const nearestX = (nearest - 2.5) * GUITAR_STRING_SPACING;
  if (currentString !== undefined && currentString >= 0 && currentString <= 5) {
    const currentX = (currentString - 2.5) * GUITAR_STRING_SPACING;
    // Keep the current string through small tracking drift; require a clear
    // movement toward another string before changing the active string.
    if (Math.abs(x - currentX) <= GUITAR_STRING_SPACING / 2 + GUITAR_STRING_HYSTERESIS) return currentString;
  }
  return Math.abs(x - nearestX) <= 0.012 ? nearest : undefined;
}

export function resolveGuitarFret(y: number, currentFret?: number): number | undefined {
  const centers = Array.from({ length: GUITAR_FRET_COUNT + 1 }, (_, fret) => guitarFretCenter(fret));
  let nearest = 0;
  for (let fret = 1; fret < centers.length; fret += 1) {
    if (Math.abs(y - centers[fret]!) < Math.abs(y - centers[nearest]!)) nearest = fret;
  }
  if (currentFret !== undefined && currentFret >= 0 && currentFret <= GUITAR_FRET_COUNT) {
    const currentCenter = centers[currentFret]!;
    const nextCenter = centers[nearest]!;
    const midpoint = (currentCenter + nextCenter) / 2;
    const crossed = nearest > currentFret
      ? y < midpoint - GUITAR_FRET_HYSTERESIS
      : y > midpoint + GUITAR_FRET_HYSTERESIS;
    if (!crossed) return currentFret;
  }
  return Math.abs(y - centers[nearest]!) <= 0.075 ? nearest : undefined;
}

/** Resolve one fingertip position, retaining the current string/fret under jitter. */
export function mapGuitarFretboardPosition(
  x: number,
  y: number,
  z: number,
  currentString?: number,
  currentFret?: number,
): { stringIndex: number; fret: number } | undefined {
  if (Math.abs(x) >= 0.066 || y < 0.055 || y > 0.82) return undefined;

  const hasActivePosition =
    currentString !== undefined && currentString >= 0 && currentString <= 5 &&
    currentFret !== undefined && currentFret >= 0 && currentFret <= GUITAR_FRET_COUNT;
  const depthMargin = hasActivePosition ? GUITAR_DEPTH_HYSTERESIS : 0;
  if (z < 0.015 - depthMargin || z > 0.16 + depthMargin) return undefined;

  const stringIndex = resolveGuitarString(x, currentString);
  if (stringIndex === undefined) return undefined;
  const fret = resolveGuitarFret(y, currentString === stringIndex ? currentFret : undefined);
  if (fret === undefined) return undefined;
  return { stringIndex, fret };
}
