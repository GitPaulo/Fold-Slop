/**
 * Which cloth a grab actually holds, for showing it on the towel.
 *
 * Mirrors the solver's patch grab (nedo-web-sim `addSpring` with a radius): the vertices within
 * `radius` of the grabbed one in the flat pattern, weighted (1 - d²/r²)², strongest four kept.
 * A hand holds one such patch per anchor (the grabbed vertex, each pinched layer, each span point).
 */
import type { GarmentGeometry } from '../garment/mesh';

/** Most vertices one solver grab holds. */
const GRAB_VERTICES = 4;

/**
 * Per-vertex hold strength in [0, 1] (1 at each anchor) written into `out`, which is zeroed
 * first. Overlapping patches keep the strongest weight.
 */
export function grabPatchWeights(
  geometry: GarmentGeometry,
  anchors: readonly number[],
  radius: number,
  out: Float32Array,
): Float32Array {
  out.fill(0);
  const rest = geometry.positions;
  const n = geometry.vertexCount;
  const r2 = radius * radius;
  for (const a of anchors) {
    if (a < 0 || a >= n) continue;
    const ax = rest[a * 3]!;
    const ay = rest[a * 3 + 1]!;
    const az = rest[a * 3 + 2]!;
    const near: { v: number; w: number }[] = [];
    for (let v = 0; v < n; v++) {
      const dx = rest[v * 3]! - ax;
      const dy = rest[v * 3 + 1]! - ay;
      const dz = rest[v * 3 + 2]! - az;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < r2) near.push({ v, w: (1 - d2 / r2) ** 2 });
    }
    if (near.length === 0) near.push({ v: a, w: 1 });
    near.sort((p, q) => q.w - p.w);
    const max = near[0]!.w;
    for (const { v, w } of near.slice(0, GRAB_VERTICES)) out[v] = Math.max(out[v]!, w / max);
  }
  return out;
}
