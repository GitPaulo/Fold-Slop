import { describe, expect, it } from 'vitest';
import handkerchiefJson from '../../content/garments/handkerchief.json';
import { buildGarmentGeometry } from '../garment/mesh';
import { GarmentManifest, type FoldStep } from '../garment/schema';
import { applyFolds } from './folds';
import {
  boundaryMask,
  insideEdge,
  patchFrame,
  patchVertices,
  pinchLayers,
  separateLayers,
} from './pinch';

// 32 cm square.
const g = buildGarmentGeometry(GarmentManifest.parse(handkerchiefJson));
const band = boundaryMask(g);
const OPTS = { radius: 0.025, depth: 0.03, maxLayers: 4 };

const step = (a: [number, number], b: [number, number]): FoldStep => ({
  label: 'fold',
  hint: 'fold',
  a,
  b,
});
/** Left half over the right (moving side is x < 0 for a line pointing +z). */
const HALF = step([0, -1], [0, 1]);
/** Thirds: right third in, then left third over it. */
const THIRDS = [step([0.053, 1], [0.053, -1]), step([-0.053, -1], [-0.053, 1])];

/** The folded target, layers stacked 4 mm apart as the simulation keeps them. */
function folded(steps: FoldStep[]): { pos: Float32Array; layers: Int32Array } {
  const t = applyFolds(g, { id: 'p', name: 'p' }, steps, 'identity', 0.004);
  return { pos: t.positions, layers: t.localLayers };
}

/** The vertex nearest (x, z) in `pos` on the given local layer. */
function at(pos: Float32Array, layers: Int32Array, layer: number, x: number, z: number): number {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < g.vertexCount; i++) {
    if (layers[i] !== layer) continue;
    const d = Math.hypot(pos[i * 3]! - x, pos[i * 3 + 2]! - z);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

describe('pinchLayers', () => {
  it('takes the layer below when grabbing a stacked hem', () => {
    const { pos, layers } = folded([HALF]);
    const top = at(pos, layers, 1, 0.1, 0.16);
    const extra = pinchLayers(g, band, pos, top, OPTS);
    expect(extra).toHaveLength(1);
    expect(layers[extra[0]!]).toBe(0);
    expect(Math.hypot(pos[extra[0]! * 3]! - 0.1, pos[extra[0]! * 3 + 2]! - 0.16)).toBeLessThan(
      0.025,
    );
  });

  it('takes the layers above too when the bottom one is grabbed', () => {
    const { pos, layers } = folded(THIRDS);
    const bottom = at(pos, layers, 0, 0, 0.16);
    const extra = pinchLayers(g, band, pos, bottom, OPTS);
    expect(extra.map((v) => layers[v]).sort()).toEqual([1, 2]);
  });

  it('takes every layer of a three-layer hem, one vertex each', () => {
    const { pos, layers } = folded(THIRDS);
    const top = at(pos, layers, 2, 0, 0.16);
    const extra = pinchLayers(g, band, pos, top, OPTS);
    expect(extra.map((v) => layers[v]).sort()).toEqual([0, 1]);
  });

  it('holds only the top layer one row inside a stacked hem', () => {
    const { pos, layers } = folded([HALF]);
    const top = at(pos, layers, 1, 0.1, 0.16);
    const inner = insideEdge(g, band, top);
    expect(inner).not.toBe(top);
    expect(band[inner]).toBe(0);
    expect(layers[inner]).toBe(1);
    expect(
      Math.hypot(pos[inner * 3]! - pos[top * 3]!, pos[inner * 3 + 2]! - pos[top * 3 + 2]!),
    ).toBeLessThan(2 * g.edgeLength);
    expect(pinchLayers(g, band, pos, inner, OPTS)).toEqual([]);
  });

  it('insideEdge honours the filter and falls back to the edge vertex', () => {
    const v = g.boundary[0]!;
    expect(insideEdge(g, band, v, () => false)).toBe(v);
  });

  it('holds only the flap when grabbing inside it', () => {
    const { pos, layers } = folded([HALF]);
    const inner = at(pos, layers, 1, 0.08, 0);
    expect(band[inner]).toBe(0);
    expect(pinchLayers(g, band, pos, inner, OPTS)).toEqual([]);
  });

  it('holds only the flap at a flap edge lying across the body', () => {
    // Thirds: the left third's free edge lies at x ≈ +0.053, over the middle of the stack.
    const { pos, layers } = folded(THIRDS);
    const edge = at(pos, layers, 2, 0.05, 0);
    expect(band[edge]).toBe(1);
    expect(pinchLayers(g, band, pos, edge, OPTS)).toEqual([]);
  });

  it('takes nothing extra from a flat sheet', () => {
    const flat = Float32Array.from(g.positions);
    for (const v of g.boundary) expect(pinchLayers(g, band, flat, v, OPTS)).toEqual([]);
  });

  it('respects the layer limit and ignores bad vertices', () => {
    const { pos, layers } = folded(THIRDS);
    const top = at(pos, layers, 2, 0, 0.16);
    expect(pinchLayers(g, band, pos, top, { ...OPTS, maxLayers: 2 })).toHaveLength(1);
    expect(pinchLayers(g, band, pos, top, { ...OPTS, maxLayers: 1 })).toEqual([]);
    expect(pinchLayers(g, band, pos, -1, OPTS)).toEqual([]);
    expect(pinchLayers(g, band, pos, g.vertexCount, OPTS)).toEqual([]);
  });
});

describe('patchFrame', () => {
  const centre = (() => {
    let best = 0;
    let bestD = Infinity;
    for (let v = 0; v < g.vertexCount; v++) {
      const d = Math.hypot(g.positions[v * 3]! - 0.1, g.positions[v * 3 + 2]! - 0.02);
      if (d < bestD) [best, bestD] = [v, d];
    }
    return best;
  })();
  const patch = patchVertices(g, centre, 0.035);

  it('is the table frame for the flat layout', () => {
    const f = patchFrame(g, g.positions, patch)!;
    expect(f.n[1]).toBeCloseTo(1, 6);
    expect(f.t1[0]).toBeCloseTo(1, 6);
  });

  it('turns over with the cloth when a fold lays it face down', () => {
    // The right half of the square folded over onto the left: x → -x, flipped.
    const { pos } = folded([step([0, 1], [0, -1])]);
    const f = patchFrame(g, pos, patch)!;
    expect(f.n[1]).toBeLessThan(-0.99);
  });

  it('follows a patch lifted on edge', () => {
    // Rotate the sheet 90° about the z axis: the normal points along -x.
    const pos = new Float32Array(g.positions.length);
    for (let v = 0; v < g.vertexCount; v++) {
      pos[v * 3] = 0;
      pos[v * 3 + 1] = g.positions[v * 3]!;
      pos[v * 3 + 2] = g.positions[v * 3 + 2]!;
    }
    const f = patchFrame(g, pos, patch)!;
    expect(f.n[0]).toBeCloseTo(-1, 6);
  });

  it('gives up on a patch crushed to a line', () => {
    const pos = new Float32Array(g.positions);
    for (let v = 0; v < g.vertexCount; v++) pos[v * 3 + 2] = 0;
    expect(patchFrame(g, pos, patch)).toBeNull();
  });
});

describe('separateLayers', () => {
  it('keeps stack order and spreads layers at least a gap apart', () => {
    expect(separateLayers([0.004, -0.001, 0.0045, -0.009], 0.003)).toEqual([
      0.004, -0.003, 0.007, -0.009,
    ]);
  });

  it('lifts a layer level with the grabbed one above it', () => {
    expect(separateLayers([0], 0.003)).toEqual([0.003]);
  });
});
