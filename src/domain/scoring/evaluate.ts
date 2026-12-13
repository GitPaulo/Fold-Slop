/**
 * Pure fold evaluator.
 *
 * Scores a settled cloth snapshot against every permitted fold target (profiles × symmetric
 * variants). For each target the snapshot is aligned using yaw + translation only (never scale);
 * quality metrics are computed in aligned coordinates, placement in original table coordinates.
 * The best valid target wins. Independent of rendering and the solver, deterministic for a given
 * snapshot, and versioned via RULESET_VERSION.
 */
import { isReordered, type CompiledStep, type FoldTarget } from '../folding/folds';
import type { GarmentGeometry } from '../garment/mesh';
import { clamp01, fitRobust2D, silhouetteIoU, toTargetFrame } from './geometry';
import {
  FOLD_CAP,
  RULESET_VERSION,
  WEIGHTS,
  medalFor,
  type MetricKey,
  type ReasonCode,
  type ScoreBreakdown,
  type StepScore,
  type Tip,
} from './types';

export interface TableSpec {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly topY: number;
  /** Drop zone the folded garment should be centred in. */
  readonly zone: { readonly x: number; readonly z: number; readonly radius: number };
}

export interface ClothSnapshot {
  /** Runtime generation the snapshot was taken from; stale snapshots are discarded upstream. */
  readonly generation: number;
  readonly positions: Float32Array;
  /** Speed statistics at capture time (m/s). */
  readonly motion: { readonly p95: number; readonly mean: number };
}

export interface EvaluationContext {
  readonly geometry: GarmentGeometry;
  readonly targets: readonly FoldTarget[];
  readonly table: TableSpec;
  /** Simulated layer spacing per fold (fabric thickness + contact barrier), metres. */
  readonly layerSpacing: number;
  readonly basePoints: number;
  /** Optional human-readable landmark names. */
  readonly landmarkLabels?: Readonly<Record<string, string>>;
}

/** Tolerances (provisional; calibrated against simulated and hand-labelled folds). */
export const TOLERANCES = {
  /** Motion above this p95 speed (m/s) means the cloth is not settled. */
  settledP95: 0.03,
  alignSlack: 0.012,
  alignTolMin: 0.04,
  alignTolFrac: 0.12,
  /**
   * How far a folded-over point may land from where it belongs and still count, as a fraction
   * of the flap's depth (clamped to `stepReachMin..stepReachMax`, plus `alignSlack`). Full credit
   * within half of that, none beyond it: a fold that comes up a third of the way short is sloppy
   * but folded, whatever the garment's size.
   */
  stepReachFrac: 0.35,
  stepReachMin: 0.03,
  stepReachMax: 0.08,
  pairMinDy: 0.0005,
  /** Mean pair credit for a step to count as folded. */
  stepPass: 0.5,
  /** Fraction of stacked pairs upside down for a step to count as reversed. */
  stepReversed: 0.3,
  /** Fold order credit kept when the steps were done in a different order to the one asked. */
  reorderedCredit: 0.8,
  offTableFrac: 0.01,
  penetrationDepth: 0.006,
  penetrationFrac: 0.01,
  zoneSlack: 0.03,
  yawSlackDeg: 3,
  yawTolDeg: 25,
} as const;

const DEG = Math.PI / 180;

interface TargetResult {
  target: FoldTarget;
  quality: number;
  rawQuality: number;
  /** Leading fold steps judged complete. */
  completed: number;
  metrics: Record<MetricKey, number>;
  steps: StepScore[];
  reasons: ReasonCode[];
  /** The steps were done in a different order from the one the level asks for. */
  reordered: boolean;
  worstLandmark: { name: string | null; dist: number };
  areaRatio: number;
  placementDist: number;
  yawDev: number;
}

function validity(ctx: EvaluationContext, snap: ClothSnapshot): ReasonCode[] {
  const { geometry, table } = ctx;
  const p = snap.positions;
  if (p.length !== geometry.vertexCount * 3) return ['wrong_topology'];
  for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i]!)) return ['nan'];
  const n = geometry.vertexCount;
  let off = 0;
  let below = 0;
  for (let i = 0; i < n; i++) {
    const x = p[i * 3]!;
    const y = p[i * 3 + 1]!;
    const z = p[i * 3 + 2]!;
    const outside =
      x < table.minX - 0.005 ||
      x > table.maxX + 0.005 ||
      z < table.minZ - 0.005 ||
      z > table.maxZ + 0.005;
    if (outside || y < table.topY - 0.03) off++;
    else if (y < table.topY - TOLERANCES.penetrationDepth) below++;
  }
  const reasons: ReasonCode[] = [];
  if (off > n * TOLERANCES.offTableFrac) reasons.push('off_table');
  if (below > n * TOLERANCES.penetrationFrac) reasons.push('penetration');
  if (snap.motion.p95 > TOLERANCES.settledP95) reasons.push('unsettled');
  return reasons;
}

function footprintDiag(tp: Float32Array): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < tp.length; i += 3) {
    minX = Math.min(minX, tp[i]!);
    maxX = Math.max(maxX, tp[i]!);
    minZ = Math.min(minZ, tp[i + 2]!);
    maxZ = Math.max(maxZ, tp[i + 2]!);
  }
  return Math.hypot(maxX - minX, maxZ - minZ);
}

const alignTolerance = (diag: number) =>
  Math.max(TOLERANCES.alignTolMin, TOLERANCES.alignTolFrac * diag);

/** Distance at which a step's pairs stop earning credit (see `TOLERANCES.stepReachFrac`). */
export function stepReach(step: CompiledStep): number {
  const { stepReachFrac, stepReachMin, stepReachMax, alignSlack } = TOLERANCES;
  return alignSlack + Math.min(stepReachMax, Math.max(stepReachMin, stepReachFrac * step.depth));
}

/**
 * Per-step layer checks in aligned coordinates. Each stacking pair (a folded-over point and the
 * point it should lie on) earns credit for how closely the flap sits on its base: the offset
 * between the two compared with the target's, so the check is local and a fold is judged on its
 * own even when another part of the garment is off. A pair must also be roughly where THIS target
 * puts it, so a fold cannot borrow credit from a differently-mapped variant. Then the layer order:
 * the expected upper point must not be clearly below the lower one.
 */
function foldScores(
  target: FoldTarget,
  q: Float32Array,
  tol: number,
): { score: number; steps: StepScore[]; reasons: ReasonCode[] } {
  const tp = target.positions;
  const dist = (v: number) => Math.hypot(q[v * 3]! - tp[v * 3]!, q[v * 3 + 2]! - tp[v * 3 + 2]!);
  const steps: StepScore[] = [];
  const reasons: ReasonCode[] = [];
  let sum = 0;
  for (const step of target.steps) {
    const m = step.upper.length;
    if (m === 0) {
      steps.push({ label: step.label, score: 1, status: 'done' });
      sum += 1;
      continue;
    }
    const reach = Math.max(stepReach(step), TOLERANCES.alignSlack + tol / 2);
    const full = reach / 2;
    let credit = 0;
    let inverted = 0;
    for (let k = 0; k < m; k++) {
      const u = step.upper[k]!;
      const l = step.lower[k]!;
      const off = Math.hypot(
        q[u * 3]! - q[l * 3]! - (tp[u * 3]! - tp[l * 3]!),
        q[u * 3 + 2]! - q[l * 3 + 2]! - (tp[u * 3 + 2]! - tp[l * 3 + 2]!),
      );
      // Both the flap-on-base offset and where the pair lies: a mirror image of the fold (an
      // inside-out fold seen from above) stacks every pair perfectly, just in the wrong place.
      const c = clamp01((reach - Math.max(off, dist(u), dist(l))) / (reach - full));
      if (c <= 0) continue;
      // Stacked pairs that touch (|dy| tiny, common next to the crease) count as folded; only a
      // clearly lower "upper" vertex means the layer is on the wrong side.
      if (q[u * 3 + 1]! - q[l * 3 + 1]! < -TOLERANCES.pairMinDy) inverted += c;
      else credit += c;
    }
    const score = credit / m;
    let status: StepScore['status'] = 'done';
    if (inverted / m >= TOLERANCES.stepReversed) status = 'reversed';
    else if (score < TOLERANCES.stepPass) status = 'incomplete';
    if (status !== 'done') {
      const reason: ReasonCode = status === 'reversed' ? 'wrong_layer_order' : 'missing_fold';
      if (!reasons.includes(reason)) reasons.push(reason);
    }
    steps.push({ label: step.label, score, status });
    sum += score;
  }
  return { score: sum / Math.max(1, target.steps.length), steps, reasons };
}

/**
 * When the full fold fails, find the longest completed prefix of steps by checking the partial
 * targets, so feedback names the first step that is actually missing.
 */
function diagnosePartial(snap: ClothSnapshot, target: FoldTarget, raw: StepScore[]): StepScore[] {
  for (let k = target.partials.length; k >= 1; k--) {
    const partial = target.partials[k - 1]!;
    const q = toTargetFrame(snap.positions, fitRobust2D(partial.positions, snap.positions));
    const res = foldScores(partial, q, alignTolerance(footprintDiag(partial.positions)));
    if (res.reasons.length === 0) {
      return raw.map((s, i) =>
        i < k
          ? { ...s, status: 'done' as const }
          : { ...s, status: s.status === 'reversed' && i === k ? 'reversed' : 'incomplete' },
      );
    }
  }
  return raw;
}

function scoreTarget(
  ctx: EvaluationContext,
  snap: ClothSnapshot,
  target: FoldTarget,
): TargetResult {
  const { geometry, table } = ctx;
  const n = geometry.vertexCount;
  const tp = target.positions;
  const fit = fitRobust2D(tp, snap.positions);
  const q = toTargetFrame(snap.positions, fit);

  // --- A: edge / landmark alignment ----------------------------------------
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, tp[i * 3]!);
    maxX = Math.max(maxX, tp[i * 3]!);
    minZ = Math.min(minZ, tp[i * 3 + 2]!);
    maxZ = Math.max(maxZ, tp[i * 3 + 2]!);
  }
  const tol = alignTolerance(Math.hypot(maxX - minX, maxZ - minZ));
  const landmarkOf = new Map<number, string>();
  for (const [name, v] of Object.entries(geometry.landmarks)) landmarkOf.set(v, name);
  let aSum = 0;
  let worst = { name: null as string | null, dist: 0 };
  let worstLandmark = { name: null as string | null, dist: 0 };
  for (const v of geometry.edgeSamples) {
    const d = Math.hypot(q[v * 3]! - tp[v * 3]!, q[v * 3 + 2]! - tp[v * 3 + 2]!);
    aSum += clamp01(1 - (d - TOLERANCES.alignSlack) / tol);
    const name = landmarkOf.get(v) ?? null;
    if (d > worst.dist) worst = { name, dist: d };
    if (name && d > worstLandmark.dist) worstLandmark = { name, dist: d };
  }
  const alignment = aSum / geometry.edgeSamples.length;
  // Prefer naming a landmark when it is nearly as bad as the worst sample.
  const reportWorst = worstLandmark.dist > worst.dist * 0.7 ? worstLandmark : worst;

  // --- F: fold / layer order -------------------------------------------------
  const fold = foldScores(target, q, tol);
  let steps = fold.steps;
  const reasons = fold.reasons;
  if (reasons.length && target.partials.length) steps = diagnosePartial(snap, target, steps);
  const reordered = isReordered(target);
  const foldOrder = fold.score * (reordered ? TOLERANCES.reorderedCredit : 1);

  // --- C: footprint / compactness ------------------------------------------
  const ras = silhouetteIoU(tp, q, geometry.triangles);
  const compactness = ras.iou;

  // --- N: neatness -----------------------------------------------------------
  const T = geometry.triangles;
  const P = snap.positions;
  let flatW = 0;
  let flatSum = 0;
  const cosHi = Math.cos(5 * DEG);
  const cosLo = Math.cos(30 * DEG);
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t]!;
    const b = T[t + 1]!;
    const c = T[t + 2]!;
    if (target.creaseMask[a] || target.creaseMask[b] || target.creaseMask[c]) continue;
    const ux = P[b * 3]! - P[a * 3]!;
    const uy = P[b * 3 + 1]! - P[a * 3 + 1]!;
    const uz = P[b * 3 + 2]! - P[a * 3 + 2]!;
    const vx = P[c * 3]! - P[a * 3]!;
    const vy = P[c * 3 + 1]! - P[a * 3 + 1]!;
    const vz = P[c * 3 + 2]! - P[a * 3 + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) continue;
    const area = len / 2;
    flatSum += area * clamp01((Math.abs(ny) / len - cosLo) / (cosHi - cosLo));
    flatW += area;
  }
  const flatness = flatW > 0 ? flatSum / flatW : 0;
  const heights = new Float64Array(n);
  for (let i = 0; i < n; i++) heights[i] = P[i * 3 + 1]! - table.topY;
  heights.sort();
  const h98 = heights[Math.min(n - 1, Math.floor(n * 0.98))]!;
  const expected = target.stackDepth * ctx.layerSpacing + 0.01;
  const heightScore = clamp01(1 - (h98 - expected) / 0.05);
  const neatness = 0.75 * flatness + 0.25 * heightScore;

  // --- P: placement (original coordinates) -----------------------------------
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < n; i++) {
    cx += P[i * 3]!;
    cz += P[i * 3 + 2]!;
  }
  cx /= n;
  cz /= n;
  const placementDist = Math.hypot(cx - table.zone.x, cz - table.zone.z);
  const posScore = clamp01(1 - (placementDist - TOLERANCES.zoneSlack) / table.zone.radius);
  const quarter = Math.PI / 2;
  const yaw = ((fit.theta % quarter) + quarter) % quarter;
  const yawDev = Math.min(yaw, quarter - yaw) / DEG;
  const yawScore = clamp01(1 - (yawDev - TOLERANCES.yawSlackDeg) / TOLERANCES.yawTolDeg);
  const placement = 0.6 * posScore + 0.4 * yawScore;

  const metrics = { alignment, foldOrder, compactness, neatness, placement };
  let raw = 0;
  for (const k of Object.keys(WEIGHTS) as MetricKey[]) raw += WEIGHTS[k] * metrics[k];
  raw *= 100;
  const capped = reasons.length ? Math.min(raw, FOLD_CAP) : raw;
  return {
    target,
    quality: Math.round(capped),
    rawQuality: raw,
    completed:
      steps.findIndex((st) => st.status !== 'done') === -1
        ? steps.length
        : steps.findIndex((st) => st.status !== 'done'),
    metrics,
    steps,
    reasons,
    reordered,
    worstLandmark: reportWorst,
    areaRatio: ras.areaA > 0 ? ras.areaB / ras.areaA : 0,
    placementDist,
    yawDev,
  };
}

function humanise(name: string, labels?: Readonly<Record<string, string>>): string {
  return labels?.[name] ?? name.replace(/-/g, ' ');
}

function buildTips(ctx: EvaluationContext, r: TargetResult): Tip[] {
  const tips: { weight: number; tip: Tip }[] = [];
  const bad = r.steps.find((s) => s.status !== 'done');
  if (bad) {
    const step = r.target.steps.find((s) => s.label === bad.label)!;
    tips.push({
      weight: 10,
      tip: {
        metric: 'foldOrder',
        message:
          bad.status === 'reversed'
            ? `“${bad.label}” went underneath instead of on top. ${step.hint}.`
            : `“${bad.label}” isn't done yet. ${step.hint}.`,
      },
    });
  }
  if (!bad && r.reordered) {
    const asked = r.target.order
      .map((p, i) => ({ p, label: r.target.steps[i]!.label }))
      .sort((x, y) => x.p - y.p)
      .map((s) => `“${s.label}”`);
    tips.push({
      weight: 5,
      tip: {
        metric: 'foldOrder',
        message: `Right shape, different order. This one goes ${asked.join(', then ')}.`,
      },
    });
  }
  const loss = (k: MetricKey) => WEIGHTS[k] * (1 - r.metrics[k]);
  const cm = (m: number) => `${Math.round(m * 100)} cm`;
  const msg: Record<MetricKey, string> = {
    alignment: r.worstLandmark.name
      ? `Line up the ${humanise(r.worstLandmark.name, ctx.landmarkLabels)}: it is ${cm(r.worstLandmark.dist)} off.`
      : `Line up the edges more precisely (worst edge is ${cm(r.worstLandmark.dist)} off).`,
    foldOrder: 'Make each fold lie fully on top of the layer below it.',
    compactness:
      r.areaRatio > 1.05
        ? 'Reduce the excess width: tuck in the parts sticking out.'
        : 'It is bunched up: smooth it out to the full folded size.',
    neatness: 'Smooth out wrinkles and bumps before submitting.',
    placement:
      r.placementDist > TOLERANCES.zoneSlack + 0.02
        ? `Centre the fold on the mat (${cm(r.placementDist)} away).`
        : `Square it up with the table edges (${Math.round(r.yawDev)}° off).`,
  };
  for (const k of Object.keys(WEIGHTS) as MetricKey[]) {
    if (k === 'foldOrder' && (bad || r.reordered)) continue;
    if (r.metrics[k] < 0.97) tips.push({ weight: loss(k), tip: { metric: k, message: msg[k] } });
  }
  tips.sort((a, b) => b.weight - a.weight);
  return tips.slice(0, 2).map((t) => t.tip);
}

const ZERO_METRICS: Record<MetricKey, number> = {
  alignment: 0,
  foldOrder: 0,
  compactness: 0,
  neatness: 0,
  placement: 0,
};

/**
 * The target that explains the most completed fold steps wins (fully folded targets complete all
 * steps), then higher quality, then higher uncapped quality. This keeps feedback anchored to the
 * fold the player actually made rather than a variant that happens to overlap better.
 */
function better(a: TargetResult, b: TargetResult): boolean {
  if (a.completed !== b.completed) return a.completed > b.completed;
  if (a.quality !== b.quality) return a.quality > b.quality;
  return a.rawQuality > b.rawQuality;
}

export function evaluate(ctx: EvaluationContext, snap: ClothSnapshot): ScoreBreakdown {
  const invalid = validity(ctx, snap);
  if (invalid.length || ctx.targets.length === 0) {
    return {
      valid: false,
      quality: 0,
      points: 0,
      medal: 'none',
      metrics: ZERO_METRICS,
      profileId: null,
      profileName: null,
      variant: null,
      rulesetVersion: RULESET_VERSION,
      reasons: invalid,
      tips: [],
      steps: [],
    };
  }
  let best: TargetResult | null = null;
  for (const t of ctx.targets) {
    const r = scoreTarget(ctx, snap, t);
    if (!best || better(r, best)) best = r;
  }
  const b = best!;
  return {
    valid: true,
    quality: b.quality,
    points: Math.round((ctx.basePoints * b.quality) / 100),
    medal: medalFor(b.quality),
    metrics: b.metrics,
    profileId: b.target.profileId,
    profileName: b.target.profileName,
    variant: b.target.variant,
    rulesetVersion: RULESET_VERSION,
    reasons: b.reasons,
    tips: buildTips(ctx, b),
    steps: b.steps,
  };
}
