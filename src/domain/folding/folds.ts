/**
 * Ideal fold targets.
 *
 * A fold profile is a sequence of straight-line folds. Applying it to the rest mesh yields the
 * target configuration used for scoring and for the target preview. Each step reflects the
 * moving side across its line and stacks it on top. Standing at `a` facing `b`, everything on
 * your right-hand side folds over the line.
 *
 * Alternative valid folds (e.g. left-over-right instead of right-over-left) are generated as
 * variants by conjugating the profile with the garment's symmetry group, so content authors
 * write each profile once.
 */
import type { GarmentGeometry } from '../garment/mesh';
import { vertexGrid } from '../garment/vertexGrid';
import type { FoldProfile, FoldStep, Symmetry, Vec2 } from '../garment/schema';

export interface CompiledStep {
  readonly label: string;
  readonly hint: string;
  readonly a: Vec2;
  readonly b: Vec2;
  /** Vertices moved by this step. */
  readonly movedCount: number;
  /** How far the moving side reaches from the fold line before the fold (m): the flap's size. */
  readonly depth: number;
  /** Stacking pairs created by this step: `upper[k]` must end above `lower[k]`. */
  readonly upper: Uint32Array;
  readonly lower: Uint32Array;
}

export interface FoldTarget {
  readonly profileId: string;
  readonly profileName: string;
  readonly variant: string;
  /**
   * For each step of this target, the index of the profile step it performs. Identity for the
   * authored order; a permutation for a reordered variant (same folded shape, steps done in a
   * different order, so the layers stack differently).
   */
  readonly order: readonly number[];
  /** Target positions [x, y, z]*; y is a schematic layer height (ordering only). */
  readonly positions: Float32Array;
  readonly layers: Int32Array;
  readonly steps: readonly CompiledStep[];
  /** 1 where a vertex lies inside a fold's crease zone (excluded from flatness). */
  readonly creaseMask: Uint8Array;
  /** Highest layer index + 1. */
  readonly layerCount: number;
  /**
   * Layer rank among the sheets actually stacked at each vertex's spot (0 = on the table).
   * Global `layers` give a consistent order; these give realistic heights.
   */
  readonly localLayers: Int32Array;
  /** Thickest local stack, in layers (robust maximum of localLayers + 1). */
  readonly stackDepth: number;
  /** Same variant after only the first k steps (k = 1..steps-1), for diagnosing partial folds. */
  readonly partials: readonly FoldTarget[];
}

type Mat2 = readonly [number, number, number, number];
const GENERATORS: Record<Symmetry, Mat2> = {
  mirrorX: [-1, 0, 0, 1],
  mirrorZ: [1, 0, 0, -1],
  rot180: [-1, 0, 0, -1],
  rot90: [0, -1, 1, 0],
};
const IDENTITY: Mat2 = [1, 0, 0, 1];
const mul = (m: Mat2, n: Mat2): Mat2 => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
];
const apply = (m: Mat2, p: Vec2): Vec2 => [m[0] * p[0] + m[1] * p[1], m[2] * p[0] + m[3] * p[1]];
const det = (m: Mat2) => m[0] * m[3] - m[1] * m[2];
const matKey = (m: Mat2) => m.map((v) => Math.round(v)).join(',');

/** Closure of the symmetry generators, with readable names, identity first. */
export function symmetryGroup(gens: readonly Symmetry[]): { name: string; m: Mat2 }[] {
  const out = [{ name: 'identity', m: IDENTITY }];
  const seen = new Set([matKey(IDENTITY)]);
  for (let i = 0; i < out.length; i++) {
    for (const g of gens) {
      const m = mul(GENERATORS[g], out[i]!.m);
      const k = matKey(m);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ name: out[i]!.name === 'identity' ? g : `${g}·${out[i]!.name}`, m });
    }
  }
  return out;
}

/** Conjugate fold steps by a symmetry so the same physical fold is performed mirrored/rotated. */
export function conjugateSteps(steps: readonly FoldStep[], m: Mat2): FoldStep[] {
  return steps.map((s) => {
    const a = apply(m, s.a);
    const b = apply(m, s.b);
    // A reflection flips handedness: swap ends so the same region moves.
    return det(m) < 0 ? { ...s, a: b, b: a } : { ...s, a, b };
  });
}

function sideOf(a: Vec2, b: Vec2, x: number, z: number): number {
  return (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
}

const MAX_PAIRS_PER_STEP = 240;

export function applyFolds(
  geometry: GarmentGeometry,
  profile: { id: string; name: string },
  steps: readonly FoldStep[],
  variant: string,
  thickness: number,
  order: readonly number[] = steps.map((_, i) => i),
): FoldTarget {
  const n = geometry.vertexCount;
  const pos = Float32Array.from(geometry.positions);
  const layers = new Int32Array(n);
  const creaseMask = new Uint8Array(n);
  const h = geometry.edgeLength;
  const creaseWidth = Math.max(1.5 * h, 0.025);
  const pairRadius = 0.75 * h;
  const compiled: CompiledStep[] = [];

  for (const step of steps) {
    const { a, b } = step;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    // unit normal pointing to the moving side
    const nx = -dz / len;
    const nz = dx / len;
    let maxLayer = 0;
    for (let i = 0; i < n; i++) maxLayer = Math.max(maxLayer, layers[i]!);
    const H = maxLayer + 1;

    const moved = new Uint8Array(n);
    let movedCount = 0;
    let depth = 0;
    const inCrease = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const x = pos[i * 3]!;
      const z = pos[i * 3 + 2]!;
      const s = sideOf(a, b, x, z) / len; // signed distance, >0 = moving side
      if (Math.abs(s) < creaseWidth) {
        inCrease[i] = 1;
        creaseMask[i] = 1;
      }
      if (s > 0) {
        moved[i] = 1;
        movedCount++;
        depth = Math.max(depth, s);
        pos[i * 3] = x - 2 * s * nx;
        pos[i * 3 + 2] = z - 2 * s * nz;
        layers[i] = 2 * H - 1 - layers[i]!;
      }
    }

    // Stacking pairs: each moved vertex (outside the crease) over its nearest stationary vertex.
    const cell = pairRadius;
    const grid = vertexGrid(pos, cell, (j) => !moved[j] && !inCrease[j]);
    const upper: number[] = [];
    const lower: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!moved[i] || inCrease[i]) continue;
      const x = pos[i * 3]!;
      const z = pos[i * 3 + 2]!;
      const cx = Math.floor(x / cell);
      const cz = Math.floor(z / cell);
      let best = -1;
      let bestD = pairRadius;
      for (let ox = -1; ox <= 1; ox++)
        for (let oz = -1; oz <= 1; oz++)
          for (const j of grid.get(cx + ox)?.get(cz + oz) ?? []) {
            const d = Math.hypot(pos[j * 3]! - x, pos[j * 3 + 2]! - z);
            if (d < bestD) {
              bestD = d;
              best = j;
            }
          }
      if (best >= 0) {
        upper.push(i);
        lower.push(best);
      }
    }
    // Deterministic subsample.
    const stride = Math.max(1, Math.ceil(upper.length / MAX_PAIRS_PER_STEP));
    const up = upper.filter((_, k) => k % stride === 0);
    const lo = lower.filter((_, k) => k % stride === 0);
    compiled.push({
      label: step.label,
      hint: step.hint,
      a,
      b,
      movedCount,
      depth,
      upper: new Uint32Array(up),
      lower: new Uint32Array(lo),
    });
  }

  // Later folds flip whole stacks, so orient every pair by the FINAL layer order.
  for (const step of compiled) {
    for (let k = 0; k < step.upper.length; k++) {
      const u = step.upper[k]!;
      const l = step.lower[k]!;
      if (layers[u]! < layers[l]!) {
        step.upper[k] = l;
        step.lower[k] = u;
      }
    }
  }

  let layerCount = 0;
  for (let i = 0; i < n; i++) layerCount = Math.max(layerCount, layers[i]! + 1);
  const { localLayers, stackDepth } = compactLayers(pos, layers, pairRadius);
  for (let i = 0; i < n; i++) pos[i * 3 + 1] = (localLayers[i]! + 0.5) * thickness;
  return {
    profileId: profile.id,
    profileName: profile.name,
    variant,
    order,
    positions: pos,
    layers,
    localLayers,
    stackDepth,
    steps: compiled,
    creaseMask,
    layerCount,
    partials: [],
  };
}

/** Final xz of the rest mesh after `steps` (no layers): a cheap check for equal fold shapes. */
function foldedXZ(rest: Float32Array, steps: readonly FoldStep[]): Float32Array {
  const pos = Float32Array.from(rest);
  for (const { a, b } of steps) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nx = -(b[1] - a[1]) / len;
    const nz = (b[0] - a[0]) / len;
    for (let i = 0; i < pos.length; i += 3) {
      const s = sideOf(a, b, pos[i]!, pos[i + 2]!) / len;
      if (s > 0) {
        pos[i] = pos[i]! - 2 * s * nx;
        pos[i + 2] = pos[i + 2]! - 2 * s * nz;
      }
    }
  }
  return pos;
}

function permutations(n: number): number[][] {
  if (n <= 1) return [[0]];
  const out: number[][] = [];
  for (const p of permutations(n - 1))
    for (let k = 0; k <= p.length; k++) out.push([...p.slice(0, k), n - 1, ...p.slice(k)]);
  return out;
}

/** Profiles longer than this only get their authored order (n! orders to check). */
const MAX_REORDER_STEPS = 5;

/**
 * Step orders, other than the authored one, that fold the garment into exactly the same shape:
 * folds that do not overlap or that cross at right angles can be done either way round. Only
 * the layer order differs, so a player who folds up first and in half second still made the fold.
 */
export function equivalentOrders(
  geometry: GarmentGeometry,
  steps: readonly FoldStep[],
): number[][] {
  if (steps.length < 2 || steps.length > MAX_REORDER_STEPS) return [];
  const want = foldedXZ(geometry.positions, steps);
  return permutations(steps.length).filter((p) => {
    if (p.every((v, i) => v === i)) return false;
    const got = foldedXZ(
      geometry.positions,
      p.map((i) => steps[i]!),
    );
    for (let i = 0; i < got.length; i++) if (Math.abs(got[i]! - want[i]!) > 1e-4) return false;
    return true;
  });
}

/**
 * All distinct symmetric variants of a profile (identity first), followed by the variants that
 * perform the same folds in a different order (see `equivalentOrders`).
 */
export function compileProfile(
  geometry: GarmentGeometry,
  profile: FoldProfile,
  symmetries: readonly Symmetry[],
  thickness: number,
): FoldTarget[] {
  const out: FoldTarget[] = [];
  const authored = profile.steps.map((_, i) => i);
  const orders = [authored, ...equivalentOrders(geometry, profile.steps)];
  for (const order of orders) {
    const reordered = order !== authored;
    for (const { name, m } of symmetryGroup(symmetries)) {
      const steps = conjugateSteps(
        order.map((i) => profile.steps[i]!),
        m,
      );
      const variant = reordered ? `${name}·order ${order.map((i) => i + 1).join('')}` : name;
      const partials: FoldTarget[] = [];
      for (let k = 1; k < steps.length; k++)
        partials.push(
          applyFolds(geometry, profile, steps.slice(0, k), variant, thickness, order.slice(0, k)),
        );
      const t = { ...applyFolds(geometry, profile, steps, variant, thickness, order), partials };
      const dup = out.some((o) => {
        for (let i = 0; i < o.positions.length; i++)
          if (Math.abs(o.positions[i]! - t.positions[i]!) > 1e-5) return false;
        return true;
      });
      if (!dup) out.push(t);
    }
  }
  return out;
}

/** Whether a target performs its profile's steps in a different order from the authored one. */
export const isReordered = (t: FoldTarget) => t.order.some((v, i) => v !== i);

/**
 * Compact global layer indices to local ranks: a vertex's local layer is the number of distinct
 * lower layers present within `r` of it horizontally. A shop-folded shirt is 4–6 sheets thick
 * even though repeated flips number its layers up to 2^steps.
 */
export function compactLayers(
  pos: Float32Array,
  layers: Int32Array,
  r: number,
): { localLayers: Int32Array; stackDepth: number } {
  const n = layers.length;
  const grid = vertexGrid(pos, r);
  const localLayers = new Int32Array(n);
  const below = new Set<number>();
  for (let i = 0; i < n; i++) {
    below.clear();
    const x = pos[i * 3]!;
    const z = pos[i * 3 + 2]!;
    const cx = Math.floor(x / r);
    const cz = Math.floor(z / r);
    for (let ox = -1; ox <= 1; ox++)
      for (let oz = -1; oz <= 1; oz++)
        for (const j of grid.get(cx + ox)?.get(cz + oz) ?? []) {
          if (layers[j]! >= layers[i]!) continue;
          if (Math.hypot(pos[j * 3]! - x, pos[j * 3 + 2]! - z) <= r) below.add(layers[j]!);
        }
    localLayers[i] = below.size;
  }
  const sorted = Int32Array.from(localLayers).sort();
  const stackDepth = (sorted[Math.min(n - 1, Math.floor(n * 0.995))] ?? 0) + 1;
  return { localLayers, stackDepth };
}
