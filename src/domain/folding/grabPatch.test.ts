import { describe, expect, it } from 'vitest';
import handkerchiefJson from '../../content/garments/handkerchief.json';
import { buildGarmentGeometry } from '../garment/mesh';
import { GarmentManifest } from '../garment/schema';
import { grabPatchWeights } from './grabPatch';

const g = buildGarmentGeometry(GarmentManifest.parse(handkerchiefJson));
const out = new Float32Array(g.vertexCount);
const held = (w: Float32Array) => [...w.keys()].filter((v) => w[v]! > 0);

describe('grabPatchWeights', () => {
  it('holds at most the four vertices the solver keeps, strongest at the anchor', () => {
    const w = grabPatchWeights(g, [0], 0.05, out);
    expect(held(w).length).toBeLessThanOrEqual(4);
    expect(w[0]).toBe(1);
    for (const v of held(w)) expect(w[v]).toBeLessThanOrEqual(1);
  });

  it('adds a patch per anchor (pinched layers, span points)', () => {
    const a = held(grabPatchWeights(g, [0], 0.05, out)).length;
    const far = g.vertexCount - 1;
    const both = grabPatchWeights(g, [0, far], 0.05, out);
    expect(held(both).length).toBeGreaterThan(a);
    expect(both[far]).toBe(1);
  });

  it('holds just the anchor when no other vertex is in reach', () => {
    const w = grabPatchWeights(g, [5], 1e-6, out);
    expect(held(w)).toEqual([5]);
  });
});
