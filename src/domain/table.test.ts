import { describe, expect, it } from 'vitest';
import { REACH, TABLE, clampToReach } from './table';

describe('clampToReach', () => {
  it('passes targets inside the reachable volume through unchanged', () => {
    expect(clampToReach(0.1, 0.05, -0.2)).toEqual([0.1, 0.05, -0.2]);
  });

  it('clamps far, high and below-table targets to the reachable volume', () => {
    expect(clampToReach(1e9, 50, -1e9)).toEqual([
      TABLE.maxX + REACH.margin,
      TABLE.topY + REACH.maxHeight,
      TABLE.minZ - REACH.margin,
    ]);
    expect(clampToReach(0, -5, 0)![1]).toBeCloseTo(TABLE.topY + 0.002);
  });

  it('rejects non-finite targets', () => {
    expect(clampToReach(NaN, 0, 0)).toBeNull();
    expect(clampToReach(0, Infinity, 0)).toBeNull();
    expect(clampToReach(0, 0, -Infinity)).toBeNull();
  });
});
