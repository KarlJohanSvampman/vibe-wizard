export interface KeyRangedSampleZone { readonly lowNote?: number; readonly highNote?: number; }

/** Select the nearest root-note group, preferring groups whose explicit key range covers the played note. */
export function selectSampleRoot<T extends KeyRangedSampleZone>(
  entries: Iterable<readonly [number, readonly T[]]>,
  pitch: number,
): readonly [number, readonly T[]] | undefined {
  const all = [...entries];
  if (!all.length || !Number.isFinite(pitch)) return undefined;
  const covering = all.filter(([, zones]) => zones.some(zone =>
    (zone.lowNote === undefined || pitch >= zone.lowNote) &&
    (zone.highNote === undefined || pitch <= zone.highNote)
  ));
  const candidates = covering.length ? covering : all;
  candidates.sort((a, b) => Math.abs(a[0] - pitch) - Math.abs(b[0] - pitch));
  return candidates[0];
}
