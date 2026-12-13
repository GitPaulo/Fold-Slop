/** Pure geometric helpers for scoring: rigid 2D alignment and silhouette rasterisation. */

export interface Rigid2D {
  /** Yaw (radians) rotating the target onto the actual configuration. */
  readonly theta: number;
  /** Centroids (xz) of target and actual. */
  readonly targetCentroid: readonly [number, number];
  readonly actualCentroid: readonly [number, number];
}

/**
 * Least-squares yaw + translation (no scale, no reflection) mapping target xz onto actual xz.
 * Closed form for 2D Procrustes with uniform weights.
 */
export function fitRigid2D(
  target: Float32Array,
  actual: Float32Array,
  weights?: Float64Array,
): Rigid2D {
  const n = target.length / 3;
  let tx = 0;
  let tz = 0;
  let ax = 0;
  let az = 0;
  let wSum = 0;
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i]! : 1;
    tx += w * target[i * 3]!;
    tz += w * target[i * 3 + 2]!;
    ax += w * actual[i * 3]!;
    az += w * actual[i * 3 + 2]!;
    wSum += w;
  }
  if (wSum <= 0) return fitRigid2D(target, actual);
  tx /= wSum;
  tz /= wSum;
  ax /= wSum;
  az /= wSum;
  let dot = 0;
  let cross = 0;
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i]! : 1;
    const xx = target[i * 3]! - tx;
    const xz = target[i * 3 + 2]! - tz;
    const px = actual[i * 3]! - ax;
    const pz = actual[i * 3 + 2]! - az;
    dot += w * (xx * px + xz * pz);
    cross += w * (xx * pz - xz * px);
  }
  return { theta: Math.atan2(cross, dot), targetCentroid: [tx, tz], actualCentroid: [ax, az] };
}

/** Residuals below this (m) never lose weight in the robust fit: ordinary cloth noise. */
const ROBUST_FLOOR = 0.02;

/**
 * Yaw + translation fit that is not dragged by a badly placed region (a flap folded short, a
 * corner flipped over): iteratively reweighted least squares with Huber weights. Cloth that lies
 * where it should anchors the frame, so the misplaced part shows its whole error instead of
 * sharing it with everything else, and a fold that is right stays right.
 */
export function fitRobust2D(target: Float32Array, actual: Float32Array, iterations = 4): Rigid2D {
  const n = target.length / 3;
  let fit = fitRigid2D(target, actual);
  if (n < 4) return fit;
  const res = new Float64Array(n);
  const weights = new Float64Array(n);
  for (let it = 0; it < iterations; it++) {
    const c = Math.cos(fit.theta);
    const s = Math.sin(fit.theta);
    const [tx, tz] = fit.targetCentroid;
    const [ax, az] = fit.actualCentroid;
    for (let i = 0; i < n; i++) {
      const px = target[i * 3]! - tx;
      const pz = target[i * 3 + 2]! - tz;
      res[i] = Math.hypot(
        c * px - s * pz + ax - actual[i * 3]!,
        s * px + c * pz + az - actual[i * 3 + 2]!,
      );
    }
    const sorted = Float64Array.from(res).sort();
    const k = Math.max(ROBUST_FLOOR, 1.5 * sorted[n >> 1]!);
    for (let i = 0; i < n; i++) weights[i] = res[i]! <= k ? 1 : k / res[i]!;
    fit = fitRigid2D(target, actual, weights);
  }
  return fit;
}

/** Express actual positions in the target frame (inverse of the fitted transform). y unchanged. */
export function toTargetFrame(actual: Float32Array, fit: Rigid2D): Float32Array {
  const out = new Float32Array(actual.length);
  const c = Math.cos(-fit.theta);
  const s = Math.sin(-fit.theta);
  const [ax, az] = fit.actualCentroid;
  const [tx, tz] = fit.targetCentroid;
  for (let i = 0; i < actual.length; i += 3) {
    const px = actual[i]! - ax;
    const pz = actual[i + 2]! - az;
    out[i] = c * px - s * pz + tx;
    out[i + 1] = actual[i + 1]!;
    out[i + 2] = s * px + c * pz + tz;
  }
  return out;
}

export interface RasterResult {
  readonly iou: number;
  /** Covered areas in m². */
  readonly areaA: number;
  readonly areaB: number;
}

function bbox(p: Float32Array) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    minX = Math.min(minX, p[i]!);
    maxX = Math.max(maxX, p[i]!);
    minZ = Math.min(minZ, p[i + 2]!);
    maxZ = Math.max(maxZ, p[i + 2]!);
  }
  return { minX, maxX, minZ, maxZ };
}

function rasterise(
  p: Float32Array,
  tris: Uint32Array,
  mask: Uint8Array,
  x0: number,
  z0: number,
  cell: number,
  w: number,
  hgt: number,
) {
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t]! * 3;
    const b = tris[t + 1]! * 3;
    const c = tris[t + 2]! * 3;
    const ax = p[a]!;
    const az = p[a + 2]!;
    const bx = p[b]!;
    const bz = p[b + 2]!;
    const cx = p[c]!;
    const cz = p[c + 2]!;
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-14) continue;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / cell));
    const i1 = Math.min(w - 1, Math.floor((Math.max(ax, bx, cx) - x0) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - z0) / cell));
    const j1 = Math.min(hgt - 1, Math.floor((Math.max(az, bz, cz) - z0) / cell));
    for (let j = j0; j <= j1; j++) {
      const z = z0 + (j + 0.5) * cell;
      for (let i = i0; i <= i1; i++) {
        const x = x0 + (i + 0.5) * cell;
        const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
        const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
        if (l1 >= 0 && l2 >= 0 && l1 + l2 <= 1) mask[j * w + i] = 1;
      }
    }
  }
}

/** Intersection-over-union of the top-down silhouettes of two configurations of one mesh. */
export function silhouetteIoU(a: Float32Array, b: Float32Array, tris: Uint32Array): RasterResult {
  const ba = bbox(a);
  const bb = bbox(b);
  const minX = Math.min(ba.minX, bb.minX);
  const maxX = Math.max(ba.maxX, bb.maxX);
  const minZ = Math.min(ba.minZ, bb.minZ);
  const maxZ = Math.max(ba.maxZ, bb.maxZ);
  const diag = Math.hypot(maxX - minX, maxZ - minZ);
  const cell = Math.min(0.01, Math.max(0.003, diag / 160));
  const w = Math.max(1, Math.ceil((maxX - minX) / cell));
  const hgt = Math.max(1, Math.ceil((maxZ - minZ) / cell));
  const ma = new Uint8Array(w * hgt);
  const mb = new Uint8Array(w * hgt);
  rasterise(a, tris, ma, minX, minZ, cell, w, hgt);
  rasterise(b, tris, mb, minX, minZ, cell, w, hgt);
  let inter = 0;
  let uni = 0;
  let na = 0;
  let nb = 0;
  for (let k = 0; k < ma.length; k++) {
    const x = ma[k]!;
    const y = mb[k]!;
    na += x;
    nb += y;
    if (x & y) inter++;
    if (x | y) uni++;
  }
  return { iou: uni ? inter / uni : 0, areaA: na * cell * cell, areaB: nb * cell * cell };
}

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
