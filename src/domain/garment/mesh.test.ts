import { describe, expect, it } from 'vitest';
import handkerchiefJson from '../../content/garments/handkerchief.json';
import { compileProfile, conjugateSteps, symmetryGroup } from '../folding/folds';
import { buildGarmentGeometry, geometryFingerprint } from './mesh';
import { GarmentManifest } from './schema';
import { validateGeometry } from './validate';

const manifest = GarmentManifest.parse(handkerchiefJson);

describe('buildGarmentGeometry', () => {
  const g = buildGarmentGeometry(manifest);

  it('produces a valid, single-sheet simulation mesh', () => {
    const report = validateGeometry(g);
    expect(report.issues).toEqual([]);
    expect(report.stats.boundaryLoops).toBe(1);
    expect(report.stats.minAngleDeg).toBeGreaterThan(14);
  });

  it('is deterministic', () => {
    expect(geometryFingerprint(buildGarmentGeometry(manifest))).toBe(geometryFingerprint(g));
  });

  it('covers the outline area', () => {
    expect(g.area).toBeCloseTo(0.32 * 0.32, 3);
    expect(g.bounds).toEqual({ minX: -0.16, maxX: 0.16, minZ: -0.16, maxZ: 0.16 });
  });

  it('maps landmarks to the authored corners', () => {
    const v = g.landmarks['bottom-right']!;
    expect(g.positions[v * 3]).toBeCloseTo(0.16, 5);
    expect(g.positions[v * 3 + 2]).toBeCloseTo(0.16, 5);
    expect(Object.keys(g.landmarks).sort()).toEqual(
      ['bottom-left', 'bottom-right', 'top-left', 'top-right'].sort(),
    );
  });

  it('spaces edge samples along the boundary', () => {
    expect(g.edgeSamples.length).toBeGreaterThan((4 * 0.32) / 0.04);
    for (const v of g.edgeSamples) expect(g.boundary).toContain(v);
  });

  it('keeps UVs in range', () => {
    for (const u of g.uvs) {
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThanOrEqual(1);
    }
  });
});

describe('validateGeometry', () => {
  const g = buildGarmentGeometry(manifest);

  it('detects unwelded seams', () => {
    const positions = new Float32Array(g.positions);
    // Collapse vertex 1 onto vertex 0.
    positions.set(positions.subarray(0, 3), 3);
    const r = validateGeometry({ ...g, positions });
    expect(r.issues.some((i) => i.check === 'seam-duplicate')).toBe(true);
  });

  it('detects flipped triangles', () => {
    const triangles = new Uint32Array(g.triangles);
    [triangles[1], triangles[2]] = [triangles[2]!, triangles[1]!];
    expect(validateGeometry({ ...g, triangles }).issues.some((i) => i.check === 'winding')).toBe(
      true,
    );
  });

  it('detects non-finite positions', () => {
    const positions = new Float32Array(g.positions);
    positions[5] = Number.POSITIVE_INFINITY;
    expect(validateGeometry({ ...g, positions }).valid).toBe(false);
  });
});

describe('fold targets', () => {
  const g = buildGarmentGeometry(manifest);
  const half = manifest.profiles[0]!;

  it('folds the right half onto the left half', () => {
    const [t] = compileProfile(g, half, [], 0.002);
    let maxX = -Infinity;
    for (let i = 0; i < t!.positions.length; i += 3) maxX = Math.max(maxX, t!.positions[i]!);
    expect(maxX).toBeLessThan(0.001);
    expect(t!.layerCount).toBe(2);
    expect(t!.steps[0]!.upper.length).toBeGreaterThan(20);
  });

  it('generates distinct symmetric variants for a square', () => {
    const variants = compileProfile(g, half, manifest.symmetries, 0.002);
    // Folding a square in half: 4 directions.
    expect(variants.length).toBe(4);
  });

  it('builds the full symmetry group', () => {
    expect(symmetryGroup(['mirrorX', 'mirrorZ']).length).toBe(4);
    expect(symmetryGroup(['mirrorX', 'mirrorZ', 'rot90']).length).toBe(8);
  });

  it('keeps the moving side when conjugating by a reflection', () => {
    const [s] = conjugateSteps(half.steps, [-1, 0, 0, 1]);
    // Mirrored about x: now the LEFT half (x < 0) must move.
    expect(s!.a[0]).toBeCloseTo(0);
    expect(s!.a[1]).toBe(-0.2);
    expect(s!.b[1]).toBe(0.2);
  });
});
