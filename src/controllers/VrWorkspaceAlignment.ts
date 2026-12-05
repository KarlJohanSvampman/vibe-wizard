/**
 * Pure geometry helpers for arranging floating VR workspace panels.
 *
 * Coordinates are panel-centre coordinates in metres. The caller supplies
 * half extents after applying the panel's current scale, so these helpers
 * remain independent of Three.js and can be tested without an XR runtime.
 */
export interface PanelRect {
  id: string;
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
}

export interface AlignmentGuide {
  axis: 'x' | 'y';
  coordinate: number;
  kind: 'edge' | 'center';
  targetId: string;
}

export interface AlignmentResult {
  x: number;
  y: number;
  guides: AlignmentGuide[];
}

export interface AlignmentOptions {
  threshold?: number;
  bounds?: { minX: number; maxX: number; minY: number; maxY: number };
}

const DEFAULT_THRESHOLD = 0.045;

function candidates(rect: PanelRect, axis: 'x' | 'y') {
  const center = axis === 'x' ? rect.x : rect.y;
  const half = axis === 'x' ? rect.halfWidth : rect.halfHeight;
  return [
    { value: center - half, kind: 'edge' as const },
    { value: center, kind: 'center' as const },
    { value: center + half, kind: 'edge' as const },
  ];
}

/**
 * Magnetically align a moving panel to nearby panel edges and centre lines.
 * The closest candidate wins independently per axis; ties prefer centres.
 * Guides are returned only for active snaps, allowing the renderer to show
 * temporary guide lines while a pinch-drag is in progress.
 */
export function alignPanel(
  moving: PanelRect,
  others: readonly PanelRect[],
  options: AlignmentOptions = {},
): AlignmentResult {
  const threshold = Math.max(0, options.threshold ?? DEFAULT_THRESHOLD);
  let x = moving.x;
  let y = moving.y;
  const guides: AlignmentGuide[] = [];

  for (const axis of ['x', 'y'] as const) {
    const movingCandidates = candidates(moving, axis);
    let best: { delta: number; guide: AlignmentGuide; priority: number } | undefined;

    for (const other of others) {
      if (other.id === moving.id) continue;
      for (const source of movingCandidates) {
        for (const target of candidates(other, axis)) {
          const delta = target.value - source.value;
          const distance = Math.abs(delta);
          if (distance > threshold) continue;
          const priority = source.kind === 'center' && target.kind === 'center' ? 0 : source.kind === target.kind ? 1 : 2;
          if (!best || distance < Math.abs(best.delta) - 1e-8 ||
            (Math.abs(distance - Math.abs(best.delta)) <= 1e-8 && priority < best.priority)) {
            best = {
              delta,
              priority,
              guide: {
                axis,
                coordinate: target.value,
                kind: source.kind === 'center' && target.kind === 'center' ? 'center' : 'edge',
                targetId: other.id,
              },
            };
          }
        }
      }
    }

    if (best) {
      if (axis === 'x') x += best.delta;
      else y += best.delta;
      guides.push(best.guide);
    }
  }

  const bounds = options.bounds;
  if (bounds) {
    x = Math.max(bounds.minX + moving.halfWidth, Math.min(bounds.maxX - moving.halfWidth, x));
    y = Math.max(bounds.minY + moving.halfHeight, Math.min(bounds.maxY - moving.halfHeight, y));
    // A clamped coordinate is no longer guaranteed to sit on the guide.
    for (let index = guides.length - 1; index >= 0; index -= 1) {
      const guide = guides[index]!;
      const actual = guide.axis === 'x' ? x : y;
      const expected = guide.coordinate + (guide.kind === 'center' ? 0 : 0);
      if (Math.abs(actual - expected) > threshold) guides.splice(index, 1);
    }
  }

  return { x, y, guides };
}
