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
