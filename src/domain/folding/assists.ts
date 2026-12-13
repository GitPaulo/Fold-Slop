/**
 * Folding assists: optional help that steers where the hand goes, never where the cloth goes.
 *
 * Every assist changes the hand's target (or what is drawn), and the cloth follows through the
 * solver like any other grab. Nothing here writes cloth positions, so a fold made with assists
 * is still a real fold, scored the same way.
 *
 * - Fold rail: while carrying across the fold line, the hand is drawn onto the ideal arc, a half
 *   circle about the fold line through the grabbed point, flattened by `RAIL_ARC`.
 * - Landing magnet: within `magnet` of where the grabbed point belongs, the hand is pulled onto it.
 * - Hand span: the grab also holds a stretch of the edge around the grabbed point, like two hands.
 * - Place, don't drop: letting go first lowers the cloth onto the stack (the input controller).
 * - Landing marker: a ring where the grabbed point belongs (the input controller).
 */
import type { GarmentGeometry } from '../garment/mesh';
import type { FoldTarget } from './folds';
import { fitRigid2D } from '../scoring/geometry';
import { fitSubset, stepFrames, toWorld } from './planner';

export interface AssistSettings {
  /** Show where the grabbed point belongs. */
  readonly marker: boolean;
  /** Lower the cloth onto the stack before letting go. */
  readonly place: boolean;
  /** Length of edge held around the grabbed point (m); 0 holds one point. */
  readonly span: number;
  /** Radius around the landing point that pulls the hand onto it (m); 0 is off. */
  readonly magnet: number;
  /** How strongly the hand follows the ideal arc, 0..1. */
  readonly rails: number;
}

export type AssistPreset = 'off' | 'gentle' | 'full';

export const ASSIST_PRESETS: Readonly<Record<AssistPreset, AssistSettings>> = {
  off: { marker: false, place: false, span: 0, magnet: 0, rails: 0 },
  gentle: { marker: true, place: true, span: 0.2, magnet: 0.02, rails: 0.3 },
  full: { marker: true, place: true, span: 0.34, magnet: 0.04, rails: 0.85 },
};

/** The preset we suggest to new players: help that is felt but does not fold for you. */
export const RECOMMENDED_PRESET: AssistPreset = 'gentle';

/** Height of the rail's arc relative to its radius. A full half circle drags the crease along. */
export const RAIL_ARC = 0.5;
/** A step counts as done when its moved cloth is on average this close to where it belongs. */
const STEP_DONE = 0.05;
/** Below this distance from the fold line a grab is not a carry across it. */
const MIN_RAIL_RADIUS = 0.02;

/** What a grab is for: the fold step it belongs to and where the grabbed point should go. */
export interface FoldAim {
  readonly step: number;
  readonly vertex: number;
  /** Where the grabbed point belongs (world x, z). */
  readonly target: readonly [number, number];
  /** Fold line in the world: a point on it, its unit direction and the unit normal toward the
   *  side that moves. */
  readonly origin: readonly [number, number];
  readonly dir: readonly [number, number];
  readonly normal: readonly [number, number];
  /** Distance of the grabbed point from the fold line when grabbed (rail radius, m). */
  readonly radius: number;
  /** Position of the grabbed point along the fold line (m from `origin`). */
  readonly along: number;
  /** Height of the stack the fold lands on, above the table (m). */
  readonly base: number;
}

/**
 * The first step whose result is not on the table yet, or null when all are done: the step after
 * the furthest-folded state the cloth matches. `actual` holds world positions; only x and z count.
 */
export function currentStep(
  geometry: GarmentGeometry,
  target: FoldTarget,
  actual: Float32Array,
): number | null {
  const n = geometry.vertexCount;
  for (let k = target.steps.length - 1; k >= 0; k--) {
    // Only the expected positions matter here. Build movement and exposure masks
    // once, for the step aimGrab actually selects.
    const post = (k === target.steps.length - 1 ? target : target.partials[k]!).positions;
    const fit = fitRigid2D(post, actual);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const [x, z] = toWorld(fit, post[i * 3]!, post[i * 3 + 2]!);
      sum += Math.hypot(actual[i * 3]! - x, actual[i * 3 + 2]! - z);
    }
    if (sum / n <= STEP_DONE) return k + 1 < target.steps.length ? k + 1 : null;
  }
  return 0;
}

/**
 * Aim a grab of `vertex`: the current step, and where that vertex lands in it. Null when every
 * step is done, or the vertex is not part of what the current step moves.
 */
export function aimGrab(
  geometry: GarmentGeometry,
  target: FoldTarget,
  actual: Float32Array,
  vertex: number,
): FoldAim | null {
  if (vertex < 0 || vertex >= geometry.vertexCount) return null;
  const step = currentStep(geometry, target, actual);
  if (step === null) return null;
  const f = stepFrames(geometry, target, step);
  if (!f.moved[vertex]) return null;
  const fit = fitSubset(f.pre, actual, (i) => f.moved[i] === 0);
  const { a, b } = target.steps[step]!;
  const [ax, az] = toWorld(fit, a[0], a[1]);
  const [bx, bz] = toWorld(fit, b[0], b[1]);
  const len = Math.hypot(bx - ax, bz - az) || 1;
  const dir: [number, number] = [(bx - ax) / len, (bz - az) / len];
  // Same convention as applyFolds: the moving side is to the left of a → b.
  const normal: [number, number] = [-dir[1], dir[0]];
  const px = actual[vertex * 3]! - ax;
  const pz = actual[vertex * 3 + 2]! - az;
  return {
    step,
    vertex,
    target: toWorld(fit, f.post[vertex * 3]!, f.post[vertex * 3 + 2]!),
    origin: [ax, az],
    dir,
    normal,
    radius: px * normal[0] + pz * normal[1],
    along: px * dir[0] + pz * dir[1],
    base: f.post[vertex * 3 + 1]!,
  };
}

/** A point on the ideal arc for a hand whose ground position is `s` from the fold line. */
export function railPoint(aim: FoldAim, s: number, tableY: number): [number, number, number] {
  const r = aim.radius;
  const theta = Math.acos(Math.max(-1, Math.min(1, s / r)));
  const across = r * Math.cos(theta);
  return [
    aim.origin[0] + aim.dir[0] * aim.along + aim.normal[0] * across,
    tableY + r * Math.sin(theta) * RAIL_ARC + 0.012 + aim.base,
    aim.origin[1] + aim.dir[1] * aim.along + aim.normal[1] * across,
  ];
}

/**
 * Steer a requested hand position. Returns the position to send and whether the magnet holds it.
 * With no aim, or all assists off, the request passes through unchanged.
 */
export function steerHand(
  aim: FoldAim | null,
  settings: AssistSettings,
  want: readonly [number, number, number],
  tableY: number,
): { readonly at: [number, number, number]; readonly magnet: boolean } {
  let [x, y, z] = want;
  if (!aim) return { at: [x, y, z], magnet: false };
  if (settings.rails > 0 && aim.radius > MIN_RAIL_RADIUS) {
    const s = (x - aim.origin[0]) * aim.normal[0] + (z - aim.origin[1]) * aim.normal[1];
    const [rx, ry, rz] = railPoint(aim, s, tableY);
    const w = Math.min(1, settings.rails);
    x += (rx - x) * w;
    y += (ry - y) * w;
    z += (rz - z) * w;
  }
  let magnet = false;
  if (settings.magnet > 0) {
    const d = Math.hypot(x - aim.target[0], z - aim.target[1]);
    if (d < settings.magnet) {
      const w = (1 - d / settings.magnet) * 0.85;
      x += (aim.target[0] - x) * w;
      z += (aim.target[1] - z) * w;
      magnet = true;
    }
  }
  return { at: [x, y, z], magnet };
}

/** Turning more than this along the outline is a corner, where a held edge stops. */
const CORNER = (40 * Math.PI) / 180;

/**
 * Boundary vertices within `span / 2` of `vertex` along the garment's edge (measured along the
 * outline in the flat pattern), excluding `vertex`. The stretch stops at corners: fingers hold one
 * edge. Empty when `vertex` is not on the edge.
 */
export function spanVertices(geometry: GarmentGeometry, vertex: number, span: number): number[] {
  const loop = geometry.boundary;
  const at = loop.indexOf(vertex);
  if (at < 0 || span <= 0) return [];
  const rest = geometry.positions;
  const half = span / 2;
  const headingTo = (step: number) => {
    const v = loop[(at + step + loop.length) % loop.length]!;
    return Math.atan2(rest[v * 3 + 2]! - rest[vertex * 3 + 2]!, rest[v * 3]! - rest[vertex * 3]!);
  };
  // At a corner the two neighbours are not in line: hold just the point.
  const bend = headingTo(1) - (headingTo(-1) + Math.PI);
  if (Math.abs(Math.atan2(Math.sin(bend), Math.cos(bend))) > CORNER) return [];
  const out: number[] = [];
  for (const step of [1, -1]) {
    let walked = 0;
    let prev = vertex;
    let heading: number | null = null;
    for (let k = 1; k < loop.length / 2; k++) {
      const v = loop[(at + step * k + loop.length) % loop.length]!;
      const dx = rest[v * 3]! - rest[prev * 3]!;
      const dz = rest[v * 3 + 2]! - rest[prev * 3 + 2]!;
      const h = Math.atan2(dz, dx);
      if (heading !== null) {
        const turn = Math.abs(Math.atan2(Math.sin(h - heading), Math.cos(h - heading)));
        if (turn > CORNER) break;
      }
      walked += Math.hypot(dx, dz);
      if (walked > half) break;
      out.push(v);
      prev = v;
      heading ??= h;
    }
  }
  return out;
}
