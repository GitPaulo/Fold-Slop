import { describe, expect, it } from 'vitest';
import handkerchiefJson from '../../content/garments/handkerchief.json';
import handTowelJson from '../../content/garments/hand-towel.json';
import { compileProfile, isReordered, type FoldTarget } from '../folding/folds';
import { crumple, partialTarget, placeTarget, wrinkle } from '../folding/fixtures';
import { FABRICS } from '../garment/fabrics';
import { buildGarmentGeometry } from '../garment/mesh';
import { GarmentManifest } from '../garment/schema';
import { LAYER_SPACING, TABLE } from '../table';
import { evaluate, type ClothSnapshot, type EvaluationContext } from './evaluate';

const manifest = GarmentManifest.parse(handkerchiefJson);
const geometry = buildGarmentGeometry(manifest);
const thickness = FABRICS[manifest.fabric].thickness;
const profile = (id: string) => manifest.profiles.find((p) => p.id === id)!;
const targetsFor = (id: string) =>
  compileProfile(geometry, profile(id), manifest.symmetries, thickness);

function ctxFor(targets: FoldTarget[]): EvaluationContext {
  return { geometry, targets, table: TABLE, layerSpacing: LAYER_SPACING, basePoints: 100 };
}
const snap = (positions: Float32Array, p95 = 0.002): ClothSnapshot => ({
  generation: 1,
  positions,
  motion: { p95, mean: p95 / 3 },
});
const place = (t: FoldTarget, extra: Partial<Parameters<typeof placeTarget>[1]> = {}) =>
  placeTarget(t, { topY: TABLE.topY, spacing: LAYER_SPACING, centre: [0, 0], ...extra });

describe('evaluate (handkerchief, half profile)', () => {
  const targets = targetsFor('half');
  const ctx = ctxFor(targets);
  const ideal = targets[0]!;

  it('scores a clean centred fold as perfect', () => {
    const r = evaluate(ctx, snap(place(ideal)));
    expect(r.valid).toBe(true);
    expect(r.quality).toBeGreaterThanOrEqual(98);
    expect(r.medal).toBe('perfect');
    expect(r.reasons).toEqual([]);
    expect(r.points).toBe(r.quality);
  });

  it('is deterministic for the same snapshot', () => {
    const s = snap(wrinkle(place(ideal), 7, 0.01, 0.006));
    expect(evaluate(ctx, s)).toEqual(evaluate(ctx, s));
  });

  it('is invariant to yaw except for the small placement weight', () => {
    const r0 = evaluate(ctx, snap(place(ideal)));
    const r = evaluate(ctx, snap(place(ideal, { yawDeg: 37 })));
    expect(r.metrics.alignment).toBeCloseTo(r0.metrics.alignment, 3);
    expect(r.metrics.foldOrder).toBeCloseTo(r0.metrics.foldOrder, 3);
    expect(r.metrics.compactness).toBeGreaterThan(0.95);
    expect(r.quality).toBeGreaterThanOrEqual(95);
    expect(r.metrics.placement).toBeLessThan(r0.metrics.placement);
  });

  it('accepts the mirrored (alternative valid) fold', () => {
    expect(targets.length).toBeGreaterThanOrEqual(2);
    const mirrored = targets.find((t) => t.variant === 'mirrorX')!;
    const r = evaluate(ctx, snap(place(mirrored)));
    expect(r.quality).toBeGreaterThanOrEqual(98);
    expect(r.variant).toBe('mirrorX');
  });

  it('accepts the fold rotated by 90° on a square cloth', () => {
    const rotated = targets.find((t) => t.variant.startsWith('rot90'))!;
    expect(evaluate(ctx, snap(place(rotated))).quality).toBeGreaterThanOrEqual(98);
  });

  it('caps an unfolded cloth below bronze with a missing-fold reason', () => {
    const flat = new Float32Array(geometry.positions);
    for (let i = 1; i < flat.length; i += 3) flat[i] = 0.002;
    const r = evaluate(ctx, snap(flat));
    expect(r.valid).toBe(true);
    expect(r.quality).toBeLessThan(60);
    expect(r.reasons).toContain('missing_fold');
    expect(r.tips[0]?.metric).toBe('foldOrder');
  });

  it('caps an inside-out (folded underneath) cloth with a wrong-layer reason', () => {
    const r = evaluate(ctx, snap(place(ideal, { insideOut: true })));
    expect(r.quality).toBeLessThan(60);
    expect(r.reasons).toContain('wrong_layer_order');
  });

  it('ranks clean > lightly messy > messy > crumpled', () => {
    const clean = evaluate(ctx, snap(place(ideal))).quality;
    const light = evaluate(ctx, snap(wrinkle(place(ideal), 1, 0.006, 0.004))).quality;
    const messy = evaluate(ctx, snap(wrinkle(place(ideal), 2, 0.03, 0.02))).quality;
    const ball = evaluate(ctx, snap(crumple(place(ideal), [0, 0], TABLE.topY, 0.45, 3))).quality;
    expect(clean).toBeGreaterThan(light);
    expect(light).toBeGreaterThan(messy);
    expect(messy).toBeGreaterThan(ball);
    expect(light).toBeGreaterThanOrEqual(75);
    expect(ball).toBeLessThan(60);
  });

  it('penalises a fold that is off the drop zone only through placement', () => {
    const r = evaluate(ctx, snap(place(ideal, { centre: [0.35, 0.2] })));
    expect(r.metrics.placement).toBeLessThan(0.5);
    expect(r.quality).toBeGreaterThanOrEqual(90);
    expect(r.tips.some((t) => t.metric === 'placement')).toBe(true);
  });

  describe('validity', () => {
    it('rejects NaN', () => {
      const p = place(ideal);
      p[10] = Number.NaN;
      const r = evaluate(ctx, snap(p));
      expect(r.valid).toBe(false);
      expect(r.reasons).toEqual(['nan']);
      expect(r.points).toBe(0);
    });
    it('rejects wrong topology', () => {
      expect(evaluate(ctx, snap(new Float32Array(30))).reasons).toEqual(['wrong_topology']);
    });
    it('rejects cloth that fell off the table', () => {
      const p = place(ideal, { centre: [0.69, 0] });
      expect(evaluate(ctx, snap(p)).reasons).toContain('off_table');
    });
    it('rejects cloth sunk into the table', () => {
      const p = place(ideal);
      for (let i = 1; i < p.length; i += 3) p[i] = -0.02;
      expect(evaluate(ctx, snap(p)).reasons).toContain('penetration');
    });
    it('flags unsettled snapshots instead of scoring them', () => {
      const r = evaluate(ctx, snap(place(ideal), 0.2));
      expect(r.valid).toBe(false);
      expect(r.reasons).toEqual(['unsettled']);
    });
  });
});

describe('evaluate (handkerchief, quarters profile)', () => {
  const targets = targetsFor('quarters');
  const ctx = ctxFor(targets);

  it('scores the full two-step fold highly', () => {
    expect(evaluate(ctx, snap(place(targets[0]!))).quality).toBeGreaterThanOrEqual(98);
  });

  it('caps a partial fold (first step only) and names the missing step', () => {
    const partial = partialTarget(geometry, profile('quarters').steps, 1, thickness);
    const r = evaluate(ctx, snap(place(partial)));
    expect(r.quality).toBeLessThan(60);
    expect(r.reasons).toContain('missing_fold');
    expect(r.steps.map((s) => s.status)).toEqual(['done', 'incomplete']);
    expect(r.tips[0]!.message).toContain('Fold in half again');
  });

  it('picks the best of several permitted profiles', () => {
    const both = ctxFor([...targetsFor('half'), ...targets]);
    const half = evaluate(both, snap(place(targetsFor('half')[0]!)));
    const quarters = evaluate(both, snap(place(targets[0]!)));
    expect(half.profileId).toBe('half');
    expect(quarters.profileId).toBe('quarters');
    expect(half.quality).toBeGreaterThanOrEqual(98);
    expect(quarters.quality).toBeGreaterThanOrEqual(98);
  });
});

describe('fold detection on sloppy and reordered folds', () => {
  /** Move the cloth a step folded back toward where it came from: the fold comes up short. */
  function foldShort(t: FoldTarget, k: number, by: number): Float32Array {
    const out = place(t);
    const step = t.steps[k]!;
    const pre = k === 0 ? geometry.positions : t.partials[k - 1]!.positions;
    const len = Math.hypot(step.b[0] - step.a[0], step.b[1] - step.a[1]);
    const nx = -(step.b[1] - step.a[1]) / len;
    const nz = (step.b[0] - step.a[0]) / len;
    for (let i = 0; i < geometry.vertexCount; i++) {
      const s =
        ((step.b[0] - step.a[0]) * (pre[i * 3 + 2]! - step.a[1]) -
          (step.b[1] - step.a[1]) * (pre[i * 3]! - step.a[0])) /
        len;
      if (s <= 0) continue;
      out[i * 3] = out[i * 3]! + nx * by;
      out[i * 3 + 2] = out[i * 3 + 2]! + nz * by;
    }
    return out;
  }

  it('counts a fold that comes up a little short as done, and a half-done one as missing', () => {
    const t = targetsFor('half')[0]!;
    const ctx = ctxFor(targetsFor('half'));
    const depth = t.steps[0]!.depth;
    const slightly = evaluate(ctx, snap(foldShort(t, 0, 0.2 * depth)));
    expect(slightly.reasons).toEqual([]);
    expect(slightly.quality).toBeGreaterThanOrEqual(60);
    expect(slightly.quality).toBeLessThan(95);
    const halfway = evaluate(ctx, snap(foldShort(t, 0, 0.5 * depth)));
    expect(halfway.reasons).toContain('missing_fold');
  });

  it('judges each step on its own: a short second fold does not undo the first', () => {
    const ts = targetsFor('quarters');
    const t = ts[0]!;
    const r = evaluate(ctxFor(ts), snap(foldShort(t, 1, 0.45 * t.steps[1]!.depth)));
    expect(r.steps[0]!.status).toBe('done');
    expect(r.steps[1]!.status).toBe('incomplete');
  });

  it('accepts folds made in a different order when they give the same shape', () => {
    const towel = GarmentManifest.parse(handTowelJson);
    const tg = buildGarmentGeometry(towel);
    const halfHalf = towel.profiles.find((p) => p.id === 'half-half')!;
    const ts = compileProfile(tg, halfHalf, towel.symmetries, FABRICS[towel.fabric].thickness);
    const swapped = ts.find(isReordered)!;
    expect(swapped).toBeDefined();
    const ctx: EvaluationContext = {
      geometry: tg,
      targets: ts,
      table: TABLE,
      layerSpacing: LAYER_SPACING,
      basePoints: 150,
    };
    const r = evaluate(ctx, snap(place(swapped)));
    expect(r.reasons).toEqual([]);
    expect(r.quality).toBeGreaterThanOrEqual(90);
    expect(r.tips[0]!.message).toContain('“Fold in half”, then “Fold in half again”');
    // Still caught when that order is folded underneath.
    expect(evaluate(ctx, snap(place(swapped, { insideOut: true }))).quality).toBeLessThan(60);
  });
});
