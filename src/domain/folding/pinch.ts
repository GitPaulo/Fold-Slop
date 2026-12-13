/**
 * Which layers a hand takes hold of.
 *
 * The solver's patch grab chooses its vertices by distance in the flat pattern, so on its own it
 * only ever holds the layer that was touched. Carrying a folded stack that way leaves the lower
 * layers to follow by friction, and they shear off: an earlier fold comes apart when the stack is
 * folded again.
 *
 * A real hand can only get under every layer where their open edges line up (a stacked hem): take
 * the very edge and you hold the stack, take it a finger's width in and you hold the top layer. So
 * the pinch takes the other layers at the grab point only when the grab and those layers are all on
 * the garment's edge. The cloth is never moved: each extra layer gets its own grab where it lies.
 */
import type { GarmentGeometry } from '../garment/mesh';

export interface PinchOptions {
  /** Horizontal reach of the fingers (m). */
  readonly radius: number;
  /** How far above or below the grab point a layer may lie (m). */
  readonly depth: number;
  /** Most layers held in total, the touched one included. */
  readonly maxLayers: number;
}

/** 1 for vertices on the pattern's boundary: the only places fingers can get under a stack. */
export function boundaryMask(geometry: GarmentGeometry): Uint8Array {
  const out = new Uint8Array(geometry.vertexCount);
  for (const v of geometry.boundary) out[v] = 1;
  return out;
}

/**
 * The nearest vertex one row inside the edge from boundary vertex `v` (in the flat pattern), for
 * taking hold of just the top layer where a stack's edges line up. `allowed` filters candidates;
 * returns `v` itself when there is none within two edge lengths.
 */
export function insideEdge(
  geometry: GarmentGeometry,
  edge: Uint8Array,
  v: number,
  allowed: (u: number) => boolean = () => true,
): number {
  const rest = geometry.positions;
  const x = rest[v * 3]!;
  const z = rest[v * 3 + 2]!;
  let best = v;
  let bestD = 2 * geometry.edgeLength;
  for (let u = 0; u < geometry.vertexCount; u++) {
    if (edge[u] || !allowed(u)) continue;
    const d = Math.hypot(rest[u * 3]! - x, rest[u * 3 + 2]! - z);
    if (d < bestD) {
      bestD = d;
      best = u;
    }
  }
  return best;
}

/**
 * The extra vertices to hold, one per other layer at the grab point, nearest first. Fingers closing
 * on a stacked edge take every layer whichever one they touch first, so layers above count as well
 * as those below. Empty when the grab is not on the edge (`edge` from `boundaryMask`), or no other
 * layer is there.
 *
 * Two vertices count as different layers when they are more than two finger widths apart in the
 * flat pattern; nearer than that, the cloth between them already carries the load.
 */
export function pinchLayers(
  geometry: GarmentGeometry,
  edge: Uint8Array,
  current: Float32Array,
  vertex: number,
  opts: PinchOptions,
): number[] {
  const n = geometry.vertexCount;
  if (vertex < 0 || vertex >= n || !edge[vertex] || opts.maxLayers <= 1) return [];
  const rest = geometry.positions;
  const px = current[vertex * 3]!;
  const py = current[vertex * 3 + 1]!;
  const pz = current[vertex * 3 + 2]!;
  const r2 = opts.radius * opts.radius;
  const candidates: { v: number; d2: number }[] = [];
  for (let j = 0; j < n; j++) {
    if (j === vertex || !edge[j]) continue;
    if (Math.abs(py - current[j * 3 + 1]!) > opts.depth) continue;
    const dx = current[j * 3]! - px;
    const dz = current[j * 3 + 2]! - pz;
    const d2 = dx * dx + dz * dz;
    if (d2 <= r2) candidates.push({ v: j, d2 });
  }
  candidates.sort((a, b) => a.d2 - b.d2);
  const separate = 2 * opts.radius;
  const s2 = separate * separate;
  const held = [vertex];
  const out: number[] = [];
  for (const { v } of candidates) {
    if (held.length >= opts.maxLayers) break;
    const far = held.every((h) => {
      const dx = rest[v * 3]! - rest[h * 3]!;
      const dz = rest[v * 3 + 2]! - rest[h * 3 + 2]!;
      return dx * dx + dz * dz > s2;
    });
    if (!far) continue;
    held.push(v);
    out.push(v);
  }
  return out;
}

/** An orthonormal frame on the cloth: two tangents and the material normal. */
export interface PatchFrame {
  readonly t1: [number, number, number];
  readonly n: [number, number, number];
  readonly t2: [number, number, number];
}

/**
 * The vertices within `radius` of `vertex` in the flat pattern: the patch a frame is fitted to.
 */
export function patchVertices(geometry: GarmentGeometry, vertex: number, radius: number): number[] {
  const rest = geometry.positions;
  const x = rest[vertex * 3]!;
  const z = rest[vertex * 3 + 2]!;
  const out: number[] = [];
  for (let u = 0; u < geometry.vertexCount; u++)
    if (Math.hypot(rest[u * 3]! - x, rest[u * 3 + 2]! - z) <= radius) out.push(u);
  return out;
}

/**
 * Local frame of the cloth over `patch` (vertex indices) in pose `current`: the least-squares map
 * from the flat pattern's (x, z) to the pose, orthonormalised. `n` is the material normal: +y for
 * the sheet as laid out, and it turns with the cloth, so it points down once a fold has turned the
 * patch over. Null when the patch is too crumpled or too small to define a plane.
 *
 * A hand that pinches several layers holds them at fixed coordinates in this frame, so the stack
 * keeps its order through the fold instead of being squeezed through itself.
 */
export function patchFrame(
  geometry: GarmentGeometry,
  current: Float32Array,
  patch: readonly number[],
): PatchFrame | null {
  if (patch.length < 3) return null;
  const rest = geometry.positions;
  let rx = 0,
    rz = 0,
    px = 0,
    py = 0,
    pz = 0;
  for (const v of patch) {
    rx += rest[v * 3]!;
    rz += rest[v * 3 + 2]!;
    px += current[v * 3]!;
    py += current[v * 3 + 1]!;
    pz += current[v * 3 + 2]!;
  }
  const k = 1 / patch.length;
  rx *= k;
  rz *= k;
  px *= k;
  py *= k;
  pz *= k;
  // A = Σ d dᵀ (2×2, rest), B = Σ q dᵀ (3×2): F = B A⁻¹.
  let axx = 0,
    axz = 0,
    azz = 0;
  const b = [0, 0, 0, 0, 0, 0]; // rows x,y,z; columns (x, z)
  for (const v of patch) {
    const dx = rest[v * 3]! - rx;
    const dz = rest[v * 3 + 2]! - rz;
    const q = [current[v * 3]! - px, current[v * 3 + 1]! - py, current[v * 3 + 2]! - pz];
    axx += dx * dx;
    axz += dx * dz;
    azz += dz * dz;
    for (let r = 0; r < 3; r++) {
      b[r * 2]! += q[r]! * dx;
      b[r * 2 + 1]! += q[r]! * dz;
    }
  }
  const det = axx * azz - axz * axz;
  if (!(det > 1e-12)) return null;
  const ixx = azz / det;
  const ixz = -axz / det;
  const izz = axx / det;
  const fx = [0, 1, 2].map((r) => b[r * 2]! * ixx + b[r * 2 + 1]! * ixz) as [
    number,
    number,
    number,
  ];
  const fz = [0, 1, 2].map((r) => b[r * 2]! * ixz + b[r * 2 + 1]! * izz) as [
    number,
    number,
    number,
  ];
  // n = fz × fx: +y for the flat layout.
  const n: [number, number, number] = [
    fz[1] * fx[2] - fz[2] * fx[1],
    fz[2] * fx[0] - fz[0] * fx[2],
    fz[0] * fx[1] - fz[1] * fx[0],
  ];
  const nl = Math.hypot(...n);
  const scale = Math.hypot(...fx) * Math.hypot(...fz);
  // Crumpled into a line: no plane to speak of.
  if (!(scale > 0) || nl < 0.2 * scale) return null;
  n[0] /= nl;
  n[1] /= nl;
  n[2] /= nl;
  const d = fx[0] * n[0] + fx[1] * n[1] + fx[2] * n[2];
  const t1: [number, number, number] = [fx[0] - d * n[0], fx[1] - d * n[1], fx[2] - d * n[2]];
  const tl = Math.hypot(...t1);
  t1[0] /= tl;
  t1[1] /= tl;
  t1[2] /= tl;
  const t2: [number, number, number] = [
    n[1] * t1[2] - n[2] * t1[1],
    n[2] * t1[0] - n[0] * t1[2],
    n[0] * t1[1] - n[1] * t1[0],
  ];
  return { t1, n, t2 };
}

/**
 * Spread pinched layers apart along the normal: given each layer's height along the grabbed
 * layer's normal (the grabbed one at 0), push them out so neighbours in the stack are at least
 * `gap` apart, keeping their order. Layers held closer than the contact barrier are pulled into
 * each other by their grabs, which is how a pinch tangles a stack.
 */
export function separateLayers(heights: readonly number[], gap: number): number[] {
  const order = heights.map((h, i) => ({ h, i })).sort((a, b) => a.h - b.h);
  const out = new Array<number>(heights.length);
  let prev = 0;
  for (const { h, i } of order.filter((o) => o.h >= 0)) {
    prev = Math.max(h, prev + gap);
    out[i] = prev;
  }
  prev = 0;
  for (const { h, i } of order.filter((o) => o.h < 0).reverse()) {
    prev = Math.min(h, prev - gap);
    out[i] = prev;
  }
  return out;
}
