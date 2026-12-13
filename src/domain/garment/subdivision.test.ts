import { describe, expect, it } from 'vitest';
import handkerchiefJson from '../../content/garments/handkerchief.json';
import tshirtJson from '../../content/garments/t-shirt.json';
import { buildGarmentGeometry } from './mesh';
import { GarmentManifest } from './schema';
import { buildRenderSurface, evaluateRenderSurface, spreadToSurface } from './subdivision';

const square = buildGarmentGeometry(GarmentManifest.parse(handkerchiefJson));
const shirt = buildGarmentGeometry(GarmentManifest.parse(tshirtJson));

/** Fold the sheet over the line x = 0: the x > 0 half wraps round a cylinder onto the other. */
function folded(g: typeof square, radius: number): Float32Array {
  const out = new Float32Array(g.positions);
  for (let v = 0; v < g.vertexCount; v++) {
    const x = g.positions[v * 3]!;
    if (x <= 0) continue;
    const arc = Math.PI * radius;
    if (x < arc) {
      const a = x / radius;
      out[v * 3] = radius * Math.sin(a);
      out[v * 3 + 1] = radius * (1 - Math.cos(a));
    } else {
      out[v * 3] = -(x - arc);
      out[v * 3 + 1] = 2 * radius;
    }
  }
  return out;
}

describe('buildRenderSurface', () => {
  const s = buildRenderSurface(square);

  it('refines each triangle into sixteen', () => {
    expect(s.triangles.length).toBe(square.triangles.length * 16);
    expect(s.vertexCount).toBeGreaterThan(square.vertexCount * 3.5);
  });

  it('keeps stencils affine: positions sum to 1, tangents to 0', () => {
    for (let v = 0; v < s.vertexCount; v++) {
      let wp = 0,
        wa = 0,
        wb = 0;
      const start = s.ranges[v * 2]!;
      for (let e = start; e < start + s.ranges[v * 2 + 1]!; e++) {
        wp += s.entries[e * 4 + 1]!;
        wa += s.entries[e * 4 + 2]!;
        wb += s.entries[e * 4 + 3]!;
      }
      expect(wp).toBeCloseTo(1, 5);
      expect(wa).toBeCloseTo(0, 5);
      expect(wb).toBeCloseTo(0, 5);
    }
  });

  it('leaves the flat sheet flat, inside its outline, facing up', () => {
    const normals = new Float32Array(s.vertexCount * 3);
    const p = evaluateRenderSurface(s, square.positions, undefined, normals);
    const { minX, maxX, minZ, maxZ } = square.bounds;
    for (let v = 0; v < s.vertexCount; v++) {
      expect(Math.abs(p[v * 3 + 1]!)).toBeLessThan(1e-6);
      expect(p[v * 3]!).toBeGreaterThanOrEqual(minX - 1e-6);
      expect(p[v * 3]!).toBeLessThanOrEqual(maxX + 1e-6);
      expect(p[v * 3 + 2]!).toBeGreaterThanOrEqual(minZ - 1e-6);
      expect(p[v * 3 + 2]!).toBeLessThanOrEqual(maxZ + 1e-6);
      expect(normals[v * 3 + 1]!).toBeGreaterThan(0.999);
    }
  });

  it('keeps square corners and straight hems', () => {
    const p = evaluateRenderSurface(s, square.positions);
    for (const name of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) {
      const c = square.landmarks[name]!;
      // Coarse vertices keep their index in the refined mesh.
      expect(p[c * 3]).toBeCloseTo(square.positions[c * 3]!, 6);
      expect(p[c * 3 + 2]).toBeCloseTo(square.positions[c * 3 + 2]!, 6);
    }
    let onHem = 0;
    for (let v = 0; v < s.vertexCount; v++) {
      const x = p[v * 3]!;
      const z = p[v * 3 + 2]!;
      const d = Math.min(x - square.bounds.minX, square.bounds.maxX - x);
      const e = Math.min(z - square.bounds.minZ, square.bounds.maxZ - z);
      if (Math.min(d, e) < 1e-6) onHem++;
    }
    // Every coarse boundary vertex and the refined points between them.
    expect(onHem).toBe(square.boundary.length * 4);
  });

  it('rounds a fold smoothly where the coarse sheet kinks', () => {
    const coarse = folded(square, 0.004);
    const normals = new Float32Array(s.vertexCount * 3);
    const p = evaluateRenderSurface(s, coarse, undefined, normals);
    // Neighbouring render normals never turn by more than a small angle across one triangle.
    let worst = 1;
    for (let t = 0; t < s.triangles.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = s.triangles[t + e]!;
        const b = s.triangles[t + ((e + 1) % 3)]!;
        const dot =
          normals[a * 3]! * normals[b * 3]! +
          normals[a * 3 + 1]! * normals[b * 3 + 1]! +
          normals[a * 3 + 2]! * normals[b * 3 + 2]!;
        worst = Math.min(worst, dot);
      }
    }
    expect(worst).toBeGreaterThan(Math.cos((70 * Math.PI) / 180));
    // Folded layers stay apart: nothing dips below the table or above the top layer.
    for (let v = 0; v < s.vertexCount; v++) {
      expect(p[v * 3 + 1]!).toBeGreaterThan(-1e-4);
      expect(p[v * 3 + 1]!).toBeLessThan(0.008 + 1e-4);
    }
  });

  it('carries material coordinates as convex weights of one coarse triangle', () => {
    const uv = spreadToSurface(s, square.uvs, 2, new Float32Array(s.vertexCount * 2));
    for (let v = 0; v < s.vertexCount; v++) {
      const w = s.parentWeights.subarray(v * 3, v * 3 + 3);
      expect(w[0]! + w[1]! + w[2]!).toBeCloseTo(1, 6);
      expect(Math.min(...w)).toBeGreaterThanOrEqual(0);
      expect(uv[v * 2]!).toBeGreaterThanOrEqual(-1e-6);
      expect(uv[v * 2]!).toBeLessThanOrEqual(1 + 1e-6);
    }
  });

  it('handles a garment outline with concave corners', () => {
    const t = buildRenderSurface(shirt);
    const normals = new Float32Array(t.vertexCount * 3);
    evaluateRenderSurface(t, shirt.positions, undefined, normals);
    for (let v = 0; v < t.vertexCount; v++) expect(normals[v * 3 + 1]!).toBeGreaterThan(0.99);
  });
});
