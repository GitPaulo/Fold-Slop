/**
 * A smooth render surface for the simulation mesh.
 *
 * The solver runs on a coarse sheet (edges of about 2 cm), and drawing that sheet directly shows
 * its facets: a fold's crease and a lifted edge read as a few straight segments. Here the sheet
 * goes through Loop subdivision and is pushed to the limit surface, which is C² almost everywhere
 * and bends round a crease in a smooth arc.
 *
 * Topology never changes in play, so every refined vertex, and its two limit tangents, is a fixed
 * linear combination of coarse vertices: a stencil. The stencils are built once here and the GPU
 * applies them to the live solver positions each frame (engine/SmoothClothSurface.ts), so the
 * smooth surface follows the cloth with no readback.
 *
 * Boundary: the outline is treated as a crease curve (cubic B-spline rules), so straight hems stay
 * straight and the refined edge meets the table where the coarse edge did. Outline corners, where
 * the hem turns by more than `CORNER_TURN_DEG`, are kept fixed so a towel keeps square corners.
 */
import type { GarmentGeometry } from './mesh';

/** Hem turns sharper than this are corners: held in place instead of rounded off. */
export const CORNER_TURN_DEG = 30;

export interface RenderSurface {
  readonly vertexCount: number;
  /** Refined triangles, wound like the coarse ones (normal +y at rest). */
  readonly triangles: Uint32Array;
  /** Per refined vertex: [first entry, entry count] into `entries` (floats for a vertex attribute). */
  readonly ranges: Float32Array;
  /**
   * Stencil entries, 4 floats each: coarse vertex index, then its weight in the limit position, in
   * the first limit tangent and in the second. The normal is tangent1 × tangent2.
   */
  readonly entries: Float32Array;
  /**
   * Material coordinates: each refined vertex as a point of one coarse triangle (up to three coarse
   * vertices, weights summing to 1; unused slots have weight 0). For UVs and per-vertex tints.
   */
  readonly parents: Uint32Array;
  readonly parentWeights: Float32Array;
}

/** A sparse row: coarse indices and their weights. */
interface Row {
  readonly idx: number[];
  readonly w: number[];
}

/** Dense scratch accumulator for summing sparse rows without allocating maps. */
class Accumulator {
  private readonly sum: Float64Array;
  private readonly touched: number[] = [];
  private readonly seen: Uint8Array;
  constructor(n: number) {
    this.sum = new Float64Array(n);
    this.seen = new Uint8Array(n);
  }
  add(row: Row, k: number) {
    if (k === 0) return;
    for (let i = 0; i < row.idx.length; i++) {
      const j = row.idx[i]!;
      if (!this.seen[j]) {
        this.seen[j] = 1;
        this.touched.push(j);
      }
      this.sum[j]! += k * row.w[i]!;
    }
  }
  take(eps = 1e-9): Row {
    const idx: number[] = [];
    const w: number[] = [];
    this.touched.sort((a, b) => a - b);
    for (const j of this.touched) {
      if (Math.abs(this.sum[j]!) > eps) {
        idx.push(j);
        w.push(this.sum[j]!);
      }
      this.sum[j] = 0;
      this.seen[j] = 0;
    }
    this.touched.length = 0;
    return { idx, w };
  }
}

interface Topology {
  /** Unique edges as vertex pairs (a < b). */
  readonly edges: Int32Array;
  /** Triangle → its three edge ids (ab, bc, ca). */
  readonly triEdges: Int32Array;
  /** Triangles per edge (1 on the boundary). */
  readonly edgeTris: Uint8Array;
  /** Vertex → neighbour vertices. */
  readonly neighbours: number[][];
  /** Vertex → neighbours along boundary edges (two for a boundary vertex, none inside). */
  readonly rim: number[][];
}

function topology(vertexCount: number, tris: Uint32Array): Topology {
  const ids = new Map<number, number>();
  const pairs: number[] = [];
  const counts: number[] = [];
  const triEdges = new Int32Array(tris.length);
  for (let t = 0; t < tris.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = tris[t + e]!;
      const b = tris[t + ((e + 1) % 3)]!;
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const key = lo * vertexCount + hi;
      let id = ids.get(key);
      if (id === undefined) {
        id = pairs.length / 2;
        ids.set(key, id);
        pairs.push(lo, hi);
        counts.push(0);
      }
      counts[id]!++;
      triEdges[t + e] = id;
    }
  }
  const edges = new Int32Array(pairs);
  const edgeTris = new Uint8Array(counts);
  const neighbours: number[][] = Array.from({ length: vertexCount }, () => []);
  const rim: number[][] = Array.from({ length: vertexCount }, () => []);
  for (let e = 0; e < edgeTris.length; e++) {
    const a = edges[e * 2]!;
    const b = edges[e * 2 + 1]!;
    neighbours[a]!.push(b);
    neighbours[b]!.push(a);
    if (edgeTris[e] === 1) {
      rim[a]!.push(b);
      rim[b]!.push(a);
    }
  }
  return { edges, triEdges, edgeTris, neighbours, rim };
}

/** Loop's interior vertex weight for valence n. */
function loopBeta(n: number): number {
  const c = 3 / 8 + Math.cos((2 * Math.PI) / n) / 4;
  return (5 / 8 - c * c) / n;
}

/** Outline corners of the coarse sheet: rim vertices where the hem turns sharply. */
function outlineCorners(g: GarmentGeometry, topo: Topology): Uint8Array {
  const corner = new Uint8Array(g.vertexCount);
  const p = g.positions;
  const cosLimit = Math.cos((CORNER_TURN_DEG * Math.PI) / 180);
  for (let v = 0; v < g.vertexCount; v++) {
    const rim = topo.rim[v]!;
    if (rim.length === 0) continue;
    // Not a simple hem point (a pinched outline): hold it.
    if (rim.length !== 2) {
      corner[v] = 1;
      continue;
    }
    const [a, b] = rim as [number, number];
    const ax = p[v * 3]! - p[a * 3]!;
    const az = p[v * 3 + 2]! - p[a * 3 + 2]!;
    const bx = p[b * 3]! - p[v * 3]!;
    const bz = p[b * 3 + 2]! - p[v * 3 + 2]!;
    const cos = (ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz) || 1);
    if (cos < cosLimit) corner[v] = 1;
  }
  return corner;
}

interface Level {
  readonly count: number;
  readonly tris: Uint32Array;
  readonly topo: Topology;
  /** Position of each vertex as a combination of coarse vertices. */
  readonly rows: Row[];
  /** The same vertex by plain midpoint subdivision (its material point; at most 3 entries). */
  readonly linear: Row[];
  readonly corner: Uint8Array;
}

function refine(level: Level, acc: Accumulator): Level {
  const { count, tris, topo, rows, linear, corner } = level;
  const edgeCount = topo.edgeTris.length;
  const next: Row[] = new Array(count + edgeCount);
  const nextLinear: Row[] = new Array(count + edgeCount);

  // Even vertices: the old ones, smoothed.
  for (let v = 0; v < count; v++) {
    const rim = topo.rim[v]!;
    if (corner[v]) {
      acc.add(rows[v]!, 1);
    } else if (rim.length === 2) {
      acc.add(rows[v]!, 3 / 4);
      acc.add(rows[rim[0]!]!, 1 / 8);
      acc.add(rows[rim[1]!]!, 1 / 8);
    } else {
      const nb = topo.neighbours[v]!;
      const beta = loopBeta(nb.length);
      acc.add(rows[v]!, 1 - nb.length * beta);
      for (const u of nb) acc.add(rows[u]!, beta);
    }
    next[v] = acc.take();
    nextLinear[v] = linear[v]!;
  }

  // Odd vertices: one per edge. Interior edges need the two opposite vertices.
  const opposite = new Int32Array(edgeCount * 2).fill(-1);
  for (let t = 0; t < tris.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const id = topo.triEdges[t + e]!;
      const across = tris[t + ((e + 2) % 3)]!;
      if (opposite[id * 2] === -1) opposite[id * 2] = across;
      else opposite[id * 2 + 1] = across;
    }
  }
  for (let e = 0; e < edgeCount; e++) {
    const a = topo.edges[e * 2]!;
    const b = topo.edges[e * 2 + 1]!;
    const c = opposite[e * 2]!;
    const d = opposite[e * 2 + 1]!;
    if (topo.edgeTris[e] !== 2 || c < 0 || d < 0) {
      acc.add(rows[a]!, 1 / 2);
      acc.add(rows[b]!, 1 / 2);
    } else {
      acc.add(rows[a]!, 3 / 8);
      acc.add(rows[b]!, 3 / 8);
      acc.add(rows[c]!, 1 / 8);
      acc.add(rows[d]!, 1 / 8);
    }
    next[count + e] = acc.take();
    acc.add(linear[a]!, 1 / 2);
    acc.add(linear[b]!, 1 / 2);
    nextLinear[count + e] = acc.take();
  }

  // Each triangle splits in four, keeping its winding.
  const nextTris = new Uint32Array(tris.length * 4);
  for (let t = 0, o = 0; t < tris.length; t += 3) {
    const a = tris[t]!;
    const b = tris[t + 1]!;
    const c = tris[t + 2]!;
    const ab = count + topo.triEdges[t]!;
    const bc = count + topo.triEdges[t + 1]!;
    const ca = count + topo.triEdges[t + 2]!;
    nextTris.set([a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca], o);
    o += 12;
  }
  const nextCorner = new Uint8Array(count + edgeCount);
  nextCorner.set(corner);
  const total = count + edgeCount;
  return {
    count: total,
    tris: nextTris,
    topo: topology(total, nextTris),
    rows: next,
    linear: nextLinear,
    corner: nextCorner,
  };
}

/**
 * The one-ring of interior vertex `v` in fan order, from the triangles' winding. Null if the fan
 * doesn't close (never for a manifold interior vertex).
 */
function orderedRing(v: number, incident: number[], tris: Uint32Array): number[] | null {
  const after = new Map<number, number>();
  for (const t of incident) {
    const i = tris[t] === v ? 0 : tris[t + 1] === v ? 1 : 2;
    after.set(tris[t + ((i + 1) % 3)]!, tris[t + ((i + 2) % 3)]!);
  }
  const start = after.keys().next().value;
  if (start === undefined) return null;
  const ring: number[] = [start];
  for (let u = after.get(start); u !== undefined && u !== start; u = after.get(u)) {
    ring.push(u);
    if (ring.length > after.size) return null;
  }
  return ring.length === after.size ? ring : null;
}

/** Evaluate a row on coarse rest positions (x, z), for orienting the tangents. */
function restXZ(row: Row, rest: Float32Array): [number, number] {
  let x = 0;
  let z = 0;
  for (let i = 0; i < row.idx.length; i++) {
    x += row.w[i]! * rest[row.idx[i]! * 3]!;
    z += row.w[i]! * rest[row.idx[i]! * 3 + 2]!;
  }
  return [x, z];
}

/**
 * Build the smooth render surface: `levels` rounds of Loop subdivision, then limit positions and
 * limit tangents, all as stencils over the coarse vertices of `g`.
 */
export function buildRenderSurface(g: GarmentGeometry, levels = 2): RenderSurface {
  const n = g.vertexCount;
  const acc = new Accumulator(n);
  const unit = (v: number): Row => ({ idx: [v], w: [1] });
  const rows0 = Array.from({ length: n }, (_, v) => unit(v));
  const topo0 = topology(n, g.triangles);
  let level: Level = {
    count: n,
    tris: g.triangles,
    topo: topo0,
    rows: rows0,
    linear: rows0,
    corner: outlineCorners(g, topo0),
  };
  for (let i = 0; i < levels; i++) level = refine(level, acc);

  const { count, tris, topo, rows, linear, corner } = level;
  const incident: number[][] = Array.from({ length: count }, () => []);
  for (let t = 0; t < tris.length; t += 3) {
    incident[tris[t]!]!.push(t);
    incident[tris[t + 1]!]!.push(t);
    incident[tris[t + 2]!]!.push(t);
  }

  const ranges = new Float32Array(count * 2);
  const entries: number[] = [];
  const parents = new Uint32Array(count * 3);
  const parentWeights = new Float32Array(count * 3);
  const index = new Map<number, number>();

  for (let v = 0; v < count; v++) {
    const rim = topo.rim[v]!;
    const nb = topo.neighbours[v]!;
    let pos: Row;
    let t1: Row;
    let t2: Row;
    if (corner[v] || rim.length > 2) {
      // Held corner: the point itself; tangents along the two hems.
      pos = rows[v]!;
      const [a, b] = [rim[0] ?? nb[0]!, rim[1] ?? nb[1] ?? nb[0]!];
      acc.add(rows[a]!, 1);
      acc.add(rows[v]!, -1);
      t1 = acc.take();
      acc.add(rows[b]!, 1);
      acc.add(rows[v]!, -1);
      t2 = acc.take();
    } else if (rim.length === 2) {
      // Hem point: cubic B-spline limit along the hem; across it, toward the inner neighbours.
      const [a, b] = rim as [number, number];
      acc.add(rows[a]!, 1 / 6);
      acc.add(rows[v]!, 2 / 3);
      acc.add(rows[b]!, 1 / 6);
      pos = acc.take();
      acc.add(rows[b]!, 1);
      acc.add(rows[a]!, -1);
      t1 = acc.take();
      const inner = nb.filter((u) => u !== a && u !== b);
      if (inner.length) for (const u of inner) acc.add(rows[u]!, 1 / inner.length);
      else {
        acc.add(rows[a]!, 1 / 2);
        acc.add(rows[b]!, 1 / 2);
      }
      acc.add(rows[v]!, -1);
      t2 = acc.take();
    } else {
      const ring = orderedRing(v, incident[v]!, tris) ?? nb;
      const k = ring.length;
      const beta = loopBeta(k);
      const chi = 1 / (3 / (8 * beta) + k);
      acc.add(rows[v]!, 1 - k * chi);
      for (const u of ring) acc.add(rows[u]!, chi);
      pos = acc.take();
      for (let i = 0; i < k; i++) acc.add(rows[ring[i]!]!, Math.cos((2 * Math.PI * i) / k));
      t1 = acc.take();
      for (let i = 0; i < k; i++) acc.add(rows[ring[i]!]!, Math.sin((2 * Math.PI * i) / k));
      t2 = acc.take();
    }
    // Orient so tangent1 × tangent2 points +y at rest, like the coarse sheet.
    const [ux, uz] = restXZ(t1, g.positions);
    const [wx, wz] = restXZ(t2, g.positions);
    const flip = uz * wx - ux * wz < 0 ? -1 : 1;

    index.clear();
    const start = entries.length / 4;
    const slot = (j: number) => {
      let at = index.get(j);
      if (at === undefined) {
        at = entries.length;
        index.set(j, at);
        entries.push(j, 0, 0, 0);
      }
      return at;
    };
    pos.idx.forEach((j, i) => (entries[slot(j) + 1] = pos.w[i]!));
    t1.idx.forEach((j, i) => (entries[slot(j) + 2] = t1.w[i]!));
    t2.idx.forEach((j, i) => (entries[slot(j) + 3] = flip * t2.w[i]!));
    ranges[v * 2] = start;
    ranges[v * 2 + 1] = entries.length / 4 - start;

    const lin = linear[v]!;
    for (let i = 0; i < Math.min(3, lin.idx.length); i++) {
      parents[v * 3 + i] = lin.idx[i]!;
      parentWeights[v * 3 + i] = lin.w[i]!;
    }
  }

  return {
    vertexCount: count,
    triangles: tris,
    ranges,
    entries: new Float32Array(entries),
    parents,
    parentWeights,
  };
}

/**
 * Apply the stencils on the CPU: limit positions (and unit normals, if `normals` is given) of the
 * render surface for coarse `positions`. The GPU does the same each frame; this is for set-up,
 * tests and fallbacks.
 */
export function evaluateRenderSurface(
  s: RenderSurface,
  positions: Float32Array,
  out: Float32Array = new Float32Array(s.vertexCount * 3),
  normals?: Float32Array,
): Float32Array {
  for (let v = 0; v < s.vertexCount; v++) {
    const start = s.ranges[v * 2]!;
    const end = start + s.ranges[v * 2 + 1]!;
    let px = 0,
      py = 0,
      pz = 0,
      ax = 0,
      ay = 0,
      az = 0,
      bx = 0,
      by = 0,
      bz = 0;
    for (let e = start; e < end; e++) {
      const j = s.entries[e * 4]! * 3;
      const x = positions[j]!;
      const y = positions[j + 1]!;
      const z = positions[j + 2]!;
      const wp = s.entries[e * 4 + 1]!;
      const wa = s.entries[e * 4 + 2]!;
      const wb = s.entries[e * 4 + 3]!;
      px += wp * x;
      py += wp * y;
      pz += wp * z;
      ax += wa * x;
      ay += wa * y;
      az += wa * z;
      bx += wb * x;
      by += wb * y;
      bz += wb * z;
    }
    out[v * 3] = px;
    out[v * 3 + 1] = py;
    out[v * 3 + 2] = pz;
    if (normals) {
      const nx = ay * bz - az * by;
      const ny = az * bx - ax * bz;
      const nz = ax * by - ay * bx;
      const l = Math.hypot(nx, ny, nz) || 1;
      normals[v * 3] = nx / l;
      normals[v * 3 + 1] = ny / l;
      normals[v * 3 + 2] = nz / l;
    }
  }
  return out;
}

/** Spread a per-coarse-vertex value (a tint, a UV channel) over the render surface. */
export function spreadToSurface(
  s: RenderSurface,
  values: ArrayLike<number>,
  stride: number,
  out: Float32Array,
): Float32Array {
  for (let v = 0; v < s.vertexCount; v++) {
    for (let c = 0; c < stride; c++) {
      let sum = 0;
      for (let i = 0; i < 3; i++) {
        const w = s.parentWeights[v * 3 + i]!;
        if (w) sum += w * values[s.parents[v * 3 + i]! * stride + c]!;
      }
      out[v * stride + c] = sum;
    }
  }
  return out;
}
