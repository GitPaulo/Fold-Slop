/**
 * Deterministic simulation mesh generation from a garment's flat pattern outline.
 *
 * Boundary: the outline is resampled at the target edge length, keeping every authored corner.
 * Interior: a hexagonal lattice (near-equilateral triangles), clipped to stay clear of the
 * boundary, then a constrained Delaunay triangulation (poly2tri) of boundary + interior points.
 * The result is a single flat sheet at y = 0 with consistent +y winding, UVs at uniform texel
 * density, named landmarks (outline corners) and evenly spaced edge samples for scoring.
 */
import { Point, SweepContext } from 'poly2tri';
import type { GarmentManifest, Vec2 } from './schema';

export const GEOMETRY_GENERATOR_VERSION = 1;

export interface Bounds2 {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface GarmentGeometry {
  readonly garmentId: string;
  readonly garmentVersion: number;
  readonly generatorVersion: number;
  /** Rest positions [x, y, z]*, flat at y = 0, centred on the pattern origin. */
  readonly positions: Float32Array;
  readonly uvs: Float32Array;
  readonly triangles: Uint32Array;
  readonly vertexCount: number;
  /** Boundary loop vertex indices in outline order. */
  readonly boundary: Uint32Array;
  /** Landmark name → vertex index. */
  readonly landmarks: Readonly<Record<string, number>>;
  /** Boundary vertices spaced roughly `EDGE_SAMPLE_SPACING` apart (always includes landmarks). */
  readonly edgeSamples: Uint32Array;
  readonly bounds: Bounds2;
  /** Total sheet area in m². */
  readonly area: number;
  /** Mean edge length in metres. */
  readonly edgeLength: number;
}

export const EDGE_SAMPLE_SPACING = 0.03;

interface IdPoint extends Point {
  id: number;
}

function signedArea(pts: readonly Vec2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

function pointInPolygon(x: number, z: number, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!;
    const [xj, zj] = poly[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function distToSegment(x: number, z: number, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / len2)) : 0;
  return Math.hypot(x - (a[0] + t * dx), z - (a[1] + t * dz));
}

function distToPolygon(x: number, z: number, poly: readonly Vec2[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    d = Math.min(d, distToSegment(x, z, poly[i]!, poly[(i + 1) % poly.length]!));
  }
  return d;
}

export function buildGarmentGeometry(manifest: GarmentManifest): GarmentGeometry {
  const h = manifest.resolution;
  // Normalise orientation to positive signed area in (x, z).
  let outline = manifest.outline.map((p) => ({ at: p.at, name: p.name }));
  if (signedArea(outline.map((p) => p.at)) < 0) outline = outline.reverse();
  const poly = outline.map((p) => p.at);

  // --- boundary resampling ---------------------------------------------------
  const boundaryPts: Vec2[] = [];
  const landmarkAt = new Map<string, number>();
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i]!;
    const q = outline[(i + 1) % outline.length]!;
    if (p.name) landmarkAt.set(p.name, boundaryPts.length);
    const len = Math.hypot(q.at[0] - p.at[0], q.at[1] - p.at[1]);
    const n = Math.max(1, Math.round(len / h));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      boundaryPts.push([p.at[0] + t * (q.at[0] - p.at[0]), p.at[1] + t * (q.at[1] - p.at[1])]);
    }
  }

  // --- interior hexagonal lattice -------------------------------------------
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of poly) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const rowH = (h * Math.sqrt(3)) / 2;
  const interior: Vec2[] = [];
  const clearance = 0.55 * h;
  let row = 0;
  for (let z = minZ + rowH / 2; z < maxZ; z += rowH, row++) {
    const offset = row % 2 === 0 ? 0 : h / 2;
    for (let x = minX + offset; x <= maxX; x += h) {
      if (!pointInPolygon(x, z, poly)) continue;
      if (distToPolygon(x, z, poly) < clearance) continue;
      interior.push([x, z]);
    }
  }

  // --- constrained triangulation --------------------------------------------
  const all: Vec2[] = [...boundaryPts, ...interior];
  const mk = (p: Vec2, id: number): IdPoint => Object.assign(new Point(p[0], p[1]), { id });
  const contour = boundaryPts.map((p, i) => mk(p, i));
  const steiner = interior.map((p, i) => mk(p, boundaryPts.length + i));
  const ctx = new SweepContext(contour);
  ctx.addPoints(steiner);
  ctx.triangulate();
  const tris = ctx.getTriangles();

  const positions = new Float32Array(all.length * 3);
  for (let i = 0; i < all.length; i++) {
    positions[i * 3] = all[i]![0];
    positions[i * 3 + 1] = 0;
    positions[i * 3 + 2] = all[i]![1];
  }
  const triangles = new Uint32Array(tris.length * 3);
  let area = 0;
  for (let t = 0; t < tris.length; t++) {
    const [p0, p1, p2] = tris[t]!.getPoints() as [IdPoint, IdPoint, IdPoint];
    const a = p0.id;
    let b = p1.id;
    let c = p2.id;
    // Winding: normal must point +y, i.e. (b - a) × (c - a) has positive y component.
    const ax = all[a]![0];
    const az = all[a]![1];
    const cy = (all[c]![0] - ax) * (all[b]![1] - az) - (all[b]![0] - ax) * (all[c]![1] - az);
    if (cy < 0) [b, c] = [c, b];
    area += Math.abs(cy) / 2;
    triangles[t * 3] = a;
    triangles[t * 3 + 1] = b;
    triangles[t * 3 + 2] = c;
  }

  // Mean edge length
  let edgeSum = 0;
  for (let t = 0; t < triangles.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const i = triangles[t + e]!;
      const j = triangles[t + ((e + 1) % 3)]!;
      edgeSum += Math.hypot(all[i]![0] - all[j]![0], all[i]![1] - all[j]![1]);
    }
  }

  // UVs at uniform texel density (1 UV unit = longest side).
  const size = Math.max(maxX - minX, maxZ - minZ);
  const uvs = new Float32Array(all.length * 2);
  for (let i = 0; i < all.length; i++) {
    uvs[i * 2] = (all[i]![0] - minX) / size;
    uvs[i * 2 + 1] = 1 - (all[i]![1] - minZ) / size;
  }

  // Edge samples: walk the boundary, keep a vertex every ~EDGE_SAMPLE_SPACING, plus landmarks.
  const boundary = new Uint32Array(boundaryPts.map((_, i) => i));
  const sampleSet = new Set<number>(landmarkAt.values());
  let acc = EDGE_SAMPLE_SPACING;
  for (let i = 0; i < boundaryPts.length; i++) {
    const p = boundaryPts[i]!;
    const q = boundaryPts[(i + 1) % boundaryPts.length]!;
    if (acc >= EDGE_SAMPLE_SPACING) {
      sampleSet.add(i);
      acc = 0;
    }
    acc += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }

  return {
    garmentId: manifest.id,
    garmentVersion: manifest.version,
    generatorVersion: GEOMETRY_GENERATOR_VERSION,
    positions,
    uvs,
    triangles,
    vertexCount: all.length,
    boundary,
    landmarks: Object.fromEntries(landmarkAt),
    edgeSamples: new Uint32Array([...sampleSet].sort((a, b) => a - b)),
    bounds: { minX, maxX, minZ, maxZ },
    area,
    edgeLength: edgeSum / triangles.length,
  };
}

/** FNV-1a hash over the geometry buffers: a stable fingerprint for content snapshots. */
export function geometryFingerprint(g: GarmentGeometry): string {
  let h = 0x811c9dc5;
  const mix = (bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length; i++) {
      h ^= bytes[i]!;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  };
  mix(new Uint8Array(g.positions.buffer, g.positions.byteOffset, g.positions.byteLength));
  mix(new Uint8Array(g.triangles.buffer, g.triangles.byteOffset, g.triangles.byteLength));
  return `${g.vertexCount}v-${g.triangles.length / 3}t-${h.toString(16).padStart(8, '0')}`;
}
