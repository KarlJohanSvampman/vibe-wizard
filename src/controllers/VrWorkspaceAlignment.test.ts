import { describe, expect, it } from 'vitest';
import { alignPanel, type PanelRect } from './VrWorkspaceAlignment.js';

const panel = (id: string, x: number, y: number, halfWidth = 0.3, halfHeight = 0.2): PanelRect => ({
  id, x, y, halfWidth, halfHeight,
});

describe('alignPanel', () => {
  it('snaps panel centres to a nearby centre line and returns a guide', () => {
    const result = alignPanel(panel('moving', 0.018, 0), [panel('target', 0, 0)]);
    expect(result.x).toBeCloseTo(0);
    expect(result.guides).toContainEqual({ axis: 'x', coordinate: 0, kind: 'center', targetId: 'target' });
  });

  it('snaps matching edges even when panel widths differ', () => {
    const result = alignPanel(panel('moving', 0.615, 0, 0.3), [panel('target', 0, 0, 0.32)]);
    expect(result.x).toBeCloseTo(0.62);
    expect(result.guides.some(guide => guide.axis === 'x' && guide.kind === 'edge')).toBe(true);
  });

  it('does not snap beyond the magnetic threshold', () => {
    const result = alignPanel(panel('moving', 0.08, 0), [panel('target', 0, 0)], { threshold: 0.04 });
    expect(result.x).toBeCloseTo(0.08);
    expect(result.guides).toHaveLength(0);
  });

  it('ignores the moving panel itself', () => {
    const result = alignPanel(panel('moving', 0.02, 0), [panel('moving', 0, 0)]);
    expect(result.x).toBeCloseTo(0.02);
    expect(result.guides).toHaveLength(0);
  });

  it('clamps the result to workspace bounds', () => {
    const result = alignPanel(panel('moving', 1.9, 0, 0.3, 0.2), [], {
      bounds: { minX: -2, maxX: 2, minY: -1, maxY: 1 },
    });
    expect(result.x).toBeCloseTo(1.7);
  });

  it('aligns x and y independently', () => {
    const result = alignPanel(panel('moving', 0.01, 0.02), [panel('target', 0, 0)]);
    expect(result.x).toBeCloseTo(0);
    expect(result.y).toBeCloseTo(0);
    expect(result.guides.map(guide => guide.axis).sort()).toEqual(['x', 'y']);
  });
});
