import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEREMIN_VOLUME,
  normalizeThereminPoint,
  THEREMIN_RELEASE_MARGIN,
} from './ThereminSpatialMapping.js';

describe('normalizeThereminPoint', () => {
  it('maps the centre of the volume to the centre of the controller range', () => {
    expect(normalizeThereminPoint({ x: 0, y: 0, z: 0 })).toEqual({
      x: 0.5,
      y: 0.5,
    });
  });

  it('maps the lower-left and upper-right corners to normalized extremes', () => {
    const halfWidth = DEFAULT_THEREMIN_VOLUME.width / 2;
    const halfHeight = DEFAULT_THEREMIN_VOLUME.height / 2;

    expect(normalizeThereminPoint({
      x: -halfWidth,
      y: -halfHeight,
      z: 0,
    })).toEqual({ x: 0, y: 0 });

    expect(normalizeThereminPoint({
      x: halfWidth,
      y: halfHeight,
      z: 0,
    })).toEqual({ x: 1, y: 1 });
  });

  it('rejects a point outside the depth slab', () => {
    expect(normalizeThereminPoint({
      x: 0,
      y: 0,
      z: DEFAULT_THEREMIN_VOLUME.depth,
    })).toBeNull();
  });

  it('rejects points outside the horizontal and vertical boundaries', () => {
    expect(normalizeThereminPoint({ x: 1, y: 0, z: 0 })).toBeNull();
    expect(normalizeThereminPoint({ x: 0, y: -1, z: 0 })).toBeNull();
  });


  it('keeps an active hand engaged just beyond an edge and clamps to that edge', () => {
    const halfWidth = DEFAULT_THEREMIN_VOLUME.width / 2;
    expect(normalizeThereminPoint(
      { x: halfWidth + THEREMIN_RELEASE_MARGIN / 2, y: 0, z: 0 },
      DEFAULT_THEREMIN_VOLUME,
      true,
    )).toEqual({ x: 1, y: 0.5 });
  });

  it('releases after the fingertip moves beyond the expanded active boundary', () => {
    const halfWidth = DEFAULT_THEREMIN_VOLUME.width / 2;
    expect(normalizeThereminPoint(
      { x: halfWidth + THEREMIN_RELEASE_MARGIN + 0.001, y: 0, z: 0 },
      DEFAULT_THEREMIN_VOLUME,
      true,
    )).toBeNull();
  });

  it('does not use the release margin to engage an inactive hand', () => {
    const halfWidth = DEFAULT_THEREMIN_VOLUME.width / 2;
    expect(normalizeThereminPoint(
      { x: halfWidth + 0.001, y: 0, z: 0 },
      DEFAULT_THEREMIN_VOLUME,
      false,
    )).toBeNull();
  });

  it('rejects invalid dimensions and non-finite points', () => {
    expect(normalizeThereminPoint({ x: Number.NaN, y: 0, z: 0 })).toBeNull();
    expect(normalizeThereminPoint(
      { x: 0, y: 0, z: 0 },
      { width: 0, height: 1, depth: 1 },
    )).toBeNull();
  });
});
