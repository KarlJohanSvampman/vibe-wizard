export interface SampleZoneRange {
  readonly lowNote?: number;
  readonly highNote?: number;
  readonly lowVelocity?: number;
  readonly highVelocity?: number;
  readonly roundRobinGroup?: string;
}

export interface SampleZoneOverlap {
  readonly firstIndex: number;
  readonly secondIndex: number;
  readonly keyRange: readonly [number, number];
  readonly velocityRange: readonly [number, number];
}

/**
 * Find mappings that can both respond to the same key and velocity.
 * Zones in the same explicitly named round-robin group are intentional
 * alternatives and are therefore not reported as conflicts.
 */
export function findSampleZoneOverlaps<T extends SampleZoneRange>(
  zones: readonly T[],
): SampleZoneOverlap[] {
  const overlaps: SampleZoneOverlap[] = [];
  for (let firstIndex = 0; firstIndex < zones.length; firstIndex += 1) {
    const first = zones[firstIndex];
    const firstLowKey = first.lowNote ?? 0;
    const firstHighKey = first.highNote ?? 127;
    const firstLowVelocity = first.lowVelocity ?? 1;
    const firstHighVelocity = first.highVelocity ?? 127;
    for (let secondIndex = firstIndex + 1; secondIndex < zones.length; secondIndex += 1) {
      const second = zones[secondIndex];
      if (first.roundRobinGroup && first.roundRobinGroup === second.roundRobinGroup) continue;
      const lowKey = Math.max(firstLowKey, second.lowNote ?? 0);
      const highKey = Math.min(firstHighKey, second.highNote ?? 127);
      const lowVelocity = Math.max(firstLowVelocity, second.lowVelocity ?? 1);
      const highVelocity = Math.min(firstHighVelocity, second.highVelocity ?? 127);
      if (lowKey <= highKey && lowVelocity <= highVelocity) {
        overlaps.push({ firstIndex, secondIndex, keyRange: [lowKey, highKey], velocityRange: [lowVelocity, highVelocity] });
      }
    }
  }
  return overlaps;
}
