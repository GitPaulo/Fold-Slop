/**
 * Fold planner: turns a compiled fold step into hand moves on the *current* cloth state.
 *
 * Used by the scripted end-to-end checks, the debug API and (later) demo hints. Pure and
 * deterministic: it only reads positions and the fold targets.
 *
 * Strategy, mirroring what a careful player does with one hand:
 *  1. Find where the garment actually lies by fitting yaw + translation of the expected pre-fold
 *     state onto the vertices that should stay put.
 *  2. Grab the moving vertex farthest from the fold line (near the middle of the moving edge) and
 *     carry it in an arc to where the fold puts it.
 *  3. Tidy: find whichever moved boundary vertex is farthest from its target and place it, holding
 *     the cloth one row inside the edge so only the top layer comes along (see pinch.ts).
 */
import type { GarmentGeometry } from '../garment/mesh';
import { fitRigid2D, type Rigid2D } from '../scoring/geometry';
import type { FoldTarget } from './folds';
import { boundaryMask, insideEdge } from './pinch';

export type P3 = [number, number, number];

export interface HandMove {
  readonly vertex: number;
  /** World-space waypoints for the hand, ending where the vertex should be laid down. */
  readonly path: readonly P3[];
}

export interface StepFrames {
  /** Expected positions before and after this step (garment/target frame). */
  readonly pre: Float32Array;
  readonly post: Float32Array;
  /** Vertices moved by this step. */
  readonly moved: Uint8Array;
  /** Vertices that are uppermost at their spot after this step (what a player can grab). */
  readonly exposed: Uint8Array;
}

const MOVED_EPS = 0.004;
/** Height a tidy move lifts a corner above where it starts or ends. */
const TIDY_HOP = 0.04;

/** Expected states around step k (0-based) of a target. */
export function stepFrames(geometry: GarmentGeometry, target: FoldTarget, k: number): StepFrames {
  const pre = k === 0 ? geometry.positions : target.partials[k - 1]!.positions;
  const after = k === target.steps.length - 1 ? target : target.partials[k]!;
  const post = after.positions;
  const n = geometry.vertexCount;
  const moved = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const dx = post[i * 3]! - pre[i * 3]!;
    const dz = post[i * 3 + 2]! - pre[i * 3 + 2]!;
    if (Math.hypot(dx, dz) > MOVED_EPS) moved[i] = 1;
  }
  const layers = after.layers;
  return {
    pre,
    post,
    moved,
    exposed: flagNeighbours(post, EXPOSED_RADIUS, (i, j) => layers[j]! > layers[i]!, true),
  };
}

const EXPOSED_RADIUS = 0.02;

/**
 * For each vertex, whether some other vertex within `r` horizontally satisfies `match` (uniform-grid
 * neighbour search). `invert` flags the vertices with no such neighbour instead.
 */
function flagNeighbours(
  pos: Float32Array,
  r: number,
  match: (i: number, j: number) => boolean,
  invert: boolean,
): Uint8Array {
  const n = pos.length / 3;
  const out = new Uint8Array(n).fill(invert ? 1 : 0);
  const cells = new Map<string, number[]>();
  const key = (x: number, z: number) => `${Math.floor(x / r)},${Math.floor(z / r)}`;
  for (let i = 0; i < n; i++) {
    const kk = key(pos[i * 3]!, pos[i * 3 + 2]!);
    const list = cells.get(kk);
    if (list) list.push(i);
    else cells.set(kk, [i]);
  }
  for (let i = 0; i < n; i++) {
    const cx = Math.floor(pos[i * 3]! / r);
    const cz = Math.floor(pos[i * 3 + 2]! / r);
    search: for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const j of cells.get(`${cx + dx},${cz + dz}`) ?? []) {
          if (j === i || !match(i, j)) continue;
          const d = Math.hypot(pos[j * 3]! - pos[i * 3]!, pos[j * 3 + 2]! - pos[i * 3 + 2]!);
          if (d < r) {
            out[i] = invert ? 0 : 1;
            break search;
          }
        }
  }
  return out;
}

/** Fit of the expected frame onto the actual cloth, using only vertices selected by `use`. */
export function fitSubset(
  expected: Float32Array,
  actual: Float32Array,
  include: (i: number) => boolean,
): Rigid2D {
  const n = expected.length / 3;
  const idx: number[] = [];
  for (let i = 0; i < n; i++) if (include(i)) idx.push(i);
  if (idx.length < 3) return fitRigid2D(expected, actual);
  const e = new Float32Array(idx.length * 3);
  const a = new Float32Array(idx.length * 3);
  idx.forEach((v, j) => {
    for (let c = 0; c < 3; c++) {
      e[j * 3 + c] = expected[v * 3 + c]!;
      a[j * 3 + c] = actual[v * 3 + c]!;
    }
  });
  return fitRigid2D(e, a);
}

/** Map a point from the expected (target) frame to the world using a fit. */
export function toWorld(fit: Rigid2D, x: number, z: number): [number, number] {
  const c = Math.cos(fit.theta);
  const s = Math.sin(fit.theta);
  const px = x - fit.targetCentroid[0];
  const pz = z - fit.targetCentroid[1];
  return [c * px - s * pz + fit.actualCentroid[0], s * px + c * pz + fit.actualCentroid[1]];
}

/** The main carry for a step: grab near the middle of the moving edge and lay it over. */
export function planCarry(
  frames: StepFrames,
  actual: Float32Array,
  opts: { lift?: number; samples?: number; tableY?: number } = {},
): HandMove & { fit: Rigid2D } {
  const { pre, post, moved } = frames;
  const fit = fitSubset(pre, actual, (i) => moved[i] === 0);
  const n = moved.length;
  // Along-fold coordinate: direction perpendicular to the mean displacement.
  let dx = 0;
  let dz = 0;
  let cnt = 0;
  for (let i = 0; i < n; i++)
    if (moved[i]) {
      dx += post[i * 3]! - pre[i * 3]!;
      dz += post[i * 3 + 2]! - pre[i * 3 + 2]!;
      cnt++;
    }
  if (cnt === 0) throw new Error('step moves no vertices');
  const dl = Math.hypot(dx, dz) || 1;
  const ux = -dz / dl;
  const uz = dx / dl;
  let tMean = 0;
  for (let i = 0; i < n; i++) if (moved[i]) tMean += pre[i * 3]! * ux + pre[i * 3 + 2]! * uz;
  tMean /= cnt;
  let best = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < n; i++) {
    if (!moved[i]) continue;
    const disp = Math.hypot(post[i * 3]! - pre[i * 3]!, post[i * 3 + 2]! - pre[i * 3 + 2]!);
    const t = pre[i * 3]! * ux + pre[i * 3 + 2]! * uz;
    // Prefer the lowest layer so stacked layers are carried together.
    const score = disp - 0.6 * Math.abs(t - tMean) - 2 * pre[i * 3 + 1]!;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  const tableY = opts.tableY ?? 0;
  const start: P3 = [actual[best * 3]!, actual[best * 3 + 1]!, actual[best * 3 + 2]!];
  const [ex, ez] = toWorld(fit, post[best * 3]!, post[best * 3 + 2]!);
  const endY = tableY + post[best * 3 + 1]! + 0.008;
  const reach = Math.hypot(ex - start[0], ez - start[2]);
  const lift = opts.lift ?? Math.min(0.22, Math.max(0.05, reach * 0.45));
  const samples = opts.samples ?? 40;
  const path: P3[] = [];
  for (let k = 1; k <= samples; k++) {
    const t = k / samples;
    // Ease the horizontal motion; arc the height so the moving part rolls over the fold line.
    const h = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    path.push([
      start[0] + (ex - start[0]) * h,
      start[1] + (endY - start[1]) * t + Math.sin(Math.PI * t) * lift,
      start[2] + (ez - start[2]) * h,
    ]);
  }
  return { vertex: best, path, fit };
}

/**
 * Tidy pass: the moved boundary vertex with the largest horizontal error, if above `tol`, with a
 * short low path placing it where it belongs.
 */
export function planTidy(
  geometry: GarmentGeometry,
  frames: StepFrames,
  fit: Rigid2D,
  actual: Float32Array,
  tol = 0.012,
  tableY = 0,
): HandMove | null {
  let best = -1;
  let bestErr = tol;
  let bx = 0;
  let bz = 0;
  for (const v of geometry.boundary) {
    // Only what is visible on top can be grabbed; dragging a buried layer sideways would pull
    // it through the stack.
    if (!frames.moved[v] || !frames.exposed[v]) continue;
    const [x, z] = toWorld(fit, frames.post[v * 3]!, frames.post[v * 3 + 2]!);
    const err = Math.hypot(actual[v * 3]! - x, actual[v * 3 + 2]! - z);
    if (err > bestErr) {
      bestErr = err;
      best = v;
      bx = x;
      bz = z;
    }
  }
  if (best < 0) return null;
  // At the edge a hand would pinch every layer beneath; one row in it holds just this one.
  const hold = insideEdge(
    geometry,
    boundaryMask(geometry),
    best,
    (u) => !!frames.moved[u] && !!frames.exposed[u],
  );
  if (hold !== best) {
    best = hold;
    [bx, bz] = toWorld(fit, frames.post[best * 3]!, frames.post[best * 3 + 2]!);
  }
  const y = tableY + frames.post[best * 3 + 1]! + 0.006;
  const sx = actual[best * 3]!;
  const sy = actual[best * 3 + 1]!;
  const sz = actual[best * 3 + 2]!;
  // Lift clear of the stack, carry, then lower: never drag a corner sideways through layers.
  const hop = Math.max(sy, y) + TIDY_HOP;
  const path: P3[] = [];
  const seg = (n: number, f: (t: number) => P3) => {
    for (let k = 1; k <= n; k++) path.push(f(k / n));
  };
  seg(4, (t) => [sx, sy + (hop - sy) * t, sz]);
  seg(10, (t) => [sx + (bx - sx) * t, hop, sz + (bz - sz) * t]);
  seg(4, (t) => [bx, hop + (y - hop) * t, bz]);
  return { vertex: best, path };
}
