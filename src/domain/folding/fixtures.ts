/**
 * Deterministic fold fixtures: synthetic cloth snapshots used by the content gate and the
 * evaluator's acceptance tests (clean, rotated, partial, inside-out, crumpled, exploit-like).
 */
import type { GarmentGeometry } from '../garment/mesh';
import type { FoldStep } from '../garment/schema';
import { applyFolds, type FoldTarget } from './folds';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PlaceOptions {
  /** Table-top height. */
  readonly topY: number;
  /** Vertical distance between stacked layers in the simulation. */
  readonly spacing: number;
  /** Translate so the footprint centroid lands here (default: keep target coordinates). */
  readonly centre?: readonly [number, number];
  readonly yawDeg?: number;
  /** Reverse the stacking order (folded underneath instead of on top). */
  readonly insideOut?: boolean;
}

/** Physically plausible snapshot of a fold target resting on the table. */
export function placeTarget(target: FoldTarget, opts: PlaceOptions): Float32Array {
  const src = target.positions;
  const n = src.length / 3;
  const out = new Float32Array(src.length);
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < n; i++) {
    cx += src[i * 3]!;
    cz += src[i * 3 + 2]!;
  }
  cx /= n;
  cz /= n;
  const [tx, tz] = opts.centre ?? [cx, cz];
  const yaw = ((opts.yawDeg ?? 0) * Math.PI) / 180;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (let i = 0; i < n; i++) {
    const x = src[i * 3]! - cx;
    const z = src[i * 3 + 2]! - cz;
    const local = target.localLayers[i]!;
    const layer = opts.insideOut ? target.stackDepth - 1 - local : local;
    out[i * 3] = c * x - s * z + tx;
    out[i * 3 + 1] = opts.topY + 0.002 + layer * opts.spacing;
    out[i * 3 + 2] = s * x + c * z + tz;
  }
  return out;
}

/** Fold only the first `count` steps of a profile (a partial fold). */
export function partialTarget(
  geometry: GarmentGeometry,
  steps: readonly FoldStep[],
  count: number,
  thickness: number,
): FoldTarget {
  return applyFolds(
    geometry,
    { id: 'partial', name: 'partial' },
    steps.slice(0, count),
    'partial',
    thickness,
  );
}

/** Small smooth wrinkles: low-frequency height bumps plus horizontal jitter. */
export function wrinkle(
  positions: Float32Array,
  seed: number,
  amplitude: number,
  jitter: number,
): Float32Array {
  const rnd = mulberry32(seed);
  const out = Float32Array.from(positions);
  const kx = 20 + rnd() * 20;
  const kz = 20 + rnd() * 20;
  const ph = rnd() * Math.PI * 2;
  for (let i = 0; i < out.length; i += 3) {
    const x = out[i]!;
    const z = out[i + 2]!;
    out[i + 1] = out[i + 1]! + amplitude * (0.5 + 0.5 * Math.sin(kx * x + ph) * Math.sin(kz * z));
    out[i] = x + (rnd() - 0.5) * 2 * jitter;
    out[i + 2] = z + (rnd() - 0.5) * 2 * jitter;
  }
  return out;
}

/** Crumple towards a point: shrinks the footprint and piles height (a scrunched ball). */
export function crumple(
  positions: Float32Array,
  centre: readonly [number, number],
  topY: number,
  factor: number,
  seed: number,
): Float32Array {
  const rnd = mulberry32(seed);
  const out = new Float32Array(positions.length);
  for (let i = 0; i < out.length; i += 3) {
    const x = positions[i]! - centre[0];
    const z = positions[i + 2]! - centre[1];
    out[i] = centre[0] + x * factor + (rnd() - 0.5) * 0.02;
    out[i + 2] = centre[1] + z * factor + (rnd() - 0.5) * 0.02;
    out[i + 1] = topY + 0.002 + rnd() * 0.08 * (1 - factor);
  }
  return out;
}
