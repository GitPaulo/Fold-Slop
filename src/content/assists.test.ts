import { describe, expect, it } from 'vitest';
import {
  ASSIST_PRESETS,
  RAIL_ARC,
  aimGrab,
  currentStep,
  railPoint,
  spanVertices,
  steerHand,
} from '../domain/folding/assists';
import { stepFrames } from '../domain/folding/planner';
import { ContentCatalog } from './catalog';

const catalog = ContentCatalog.load();
const TABLE_Y = 0.75;

/** Target-frame positions moved onto the table, shifted by (ox, oz). */
function onTable(src: Float32Array, ox = 0.03, oz = -0.02): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    out[i] = src[i]! + ox;
    out[i + 1] = src[i + 1]! + TABLE_Y + 0.002;
    out[i + 2] = src[i + 2]! + oz;
  }
  return out;
}

describe('folding assists', () => {
  const b = catalog.bundle('hand-towel');
  const g = b.geometry;
  const target = b.targets[0]!;
  const flat = onTable(g.positions);
  const first = stepFrames(g, target, 0);
  const halfway = onTable(first.post);
  /** The vertex the step moves that lies farthest from the fold line. */
  const farMoved = (moved: Uint8Array, pre: Float32Array) => {
    const { a, b: e } = target.steps[0]!;
    let best = -1;
    let bestD = -1;
    for (let i = 0; i < g.vertexCount; i++) {
      if (!moved[i]) continue;
      const d = Math.abs(
        (e[0] - a[0]) * (pre[i * 3 + 2]! - a[1]) - (e[1] - a[1]) * (pre[i * 3]! - a[0]),
      );
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  it('knows which step the cloth is on', () => {
    expect(currentStep(g, target, flat)).toBe(0);
    expect(currentStep(g, target, halfway)).toBe(1);
    expect(currentStep(g, target, onTable(target.positions))).toBeNull();
  });

  it('aims a grab of the moving side at where that point lands', () => {
    const v = farMoved(first.moved, first.pre);
    const aim = aimGrab(g, [target], flat, v)!;
    expect(aim.step).toBe(0);
    expect(aim.radius).toBeGreaterThan(0.1);
    expect(aim.target[0]).toBeCloseTo(first.post[v * 3]! + 0.03, 3);
    expect(aim.target[1]).toBeCloseTo(first.post[v * 3 + 2]! - 0.02, 3);
    // The point that stays put has nothing to aim at.
    const still = [...g.boundary].find((i) => !first.moved[i])!;
    expect(aimGrab(g, [target], flat, still)).toBeNull();
    expect(aimGrab(g, [target], flat, -1)).toBeNull();
  });

  it('runs the rail from the grabbed point over the fold line to its landing point', () => {
    const v = farMoved(first.moved, first.pre);
    const aim = aimGrab(g, [target], flat, v)!;
    const start = railPoint(aim, aim.radius, TABLE_Y);
    expect(start[0]).toBeCloseTo(flat[v * 3]!, 3);
    expect(start[2]).toBeCloseTo(flat[v * 3 + 2]!, 3);
    const top = railPoint(aim, 0, TABLE_Y);
    expect(top[1] - TABLE_Y).toBeCloseTo(aim.radius * RAIL_ARC + 0.012 + aim.base, 4);
    const end = railPoint(aim, -aim.radius, TABLE_Y);
    expect(Math.hypot(end[0] - aim.target[0], end[2] - aim.target[1])).toBeLessThan(0.01);
  });

  it('steers by the slider amounts and passes through with assists off', () => {
    const v = farMoved(first.moved, first.pre);
    const aim = aimGrab(g, [target], flat, v)!;
    const want: [number, number, number] = [aim.origin[0], TABLE_Y + 0.07, aim.origin[1]];
    expect(steerHand(aim, ASSIST_PRESETS.off, want, TABLE_Y).at).toEqual(want);
    expect(steerHand(null, ASSIST_PRESETS.full, want, TABLE_Y).at).toEqual(want);
    const full = steerHand(aim, { ...ASSIST_PRESETS.off, rails: 1 }, want, TABLE_Y).at;
    const rail = railPoint(
      aim,
      (want[0] - aim.origin[0]) * aim.normal[0] + (want[2] - aim.origin[1]) * aim.normal[1],
      TABLE_Y,
    );
    full.forEach((c, i) => expect(c).toBeCloseTo(rail[i]!, 6));
    // The magnet pulls only inside its radius.
    const near: [number, number, number] = [aim.target[0] + 0.01, TABLE_Y + 0.02, aim.target[1]];
    const pulled = steerHand(aim, { ...ASSIST_PRESETS.off, magnet: 0.03 }, near, TABLE_Y);
    expect(pulled.magnet).toBe(true);
    expect(Math.abs(pulled.at[0] - aim.target[0])).toBeLessThan(0.01);
    const far: [number, number, number] = [aim.target[0] + 0.05, TABLE_Y + 0.02, aim.target[1]];
    expect(steerHand(aim, { ...ASSIST_PRESETS.off, magnet: 0.03 }, far, TABLE_Y).magnet).toBe(
      false,
    );
  });

  it('holds a stretch of one edge, never around a corner', () => {
    const rest = g.positions;
    const loop = [...g.boundary];
    // An edge midpoint: its two neighbours along the outline are in line.
    const mid = loop.find((v, i) => {
      const p = loop[(i - 1 + loop.length) % loop.length]!;
      const n = loop[(i + 1) % loop.length]!;
      const cross =
        (rest[v * 3]! - rest[p * 3]!) * (rest[n * 3 + 2]! - rest[v * 3 + 2]!) -
        (rest[v * 3 + 2]! - rest[p * 3 + 2]!) * (rest[n * 3]! - rest[v * 3]!);
      return Math.abs(cross) < 1e-9 && Math.abs(rest[v * 3]!) < 0.02;
    })!;
    const held = spanVertices(g, mid, 0.2);
    expect(held.length).toBeGreaterThan(4);
    for (const v of held) {
      expect(loop).toContain(v);
      const d = Math.hypot(rest[v * 3]! - rest[mid * 3]!, rest[v * 3 + 2]! - rest[mid * 3 + 2]!);
      expect(d).toBeLessThanOrEqual(0.1 + 1e-6);
      // Still on the same straight edge.
      expect(rest[v * 3 + 2]).toBeCloseTo(rest[mid * 3 + 2]!, 6);
    }
    expect(spanVertices(g, mid, 0)).toEqual([]);
    const corner = g.landmarks['top-left'] ?? Object.values(g.landmarks)[0]!;
    expect(spanVertices(g, corner, 0.2)).toEqual([]);
  });

  it('follows the fold the player is making, not one fixed variant', () => {
    // The authored fold moves one half; grabbing the other half aims the mirrored fold.
    const still = [...g.boundary].find(
      (i) => !first.moved[i] && Math.abs(g.positions[i * 3]!) > 0.1,
    )!;
    const aim = aimGrab(g, b.targets, flat, still)!;
    expect(aim).not.toBeNull();
    expect(aim.step).toBe(0);
    expect(aim.radius).toBeGreaterThan(0.05);
    // Once that mirrored fold is on the table, the assists move on to its second step.
    const mirrored = b.targets.find(
      (t) => t.variant !== target.variant && !t.variant.includes('order'),
    )!;
    const mirroredHalf = onTable(stepFrames(g, mirrored, 0).post);
    expect(currentStep(g, mirrored, mirroredHalf)).toBe(1);
    const second = stepFrames(g, mirrored, 1);
    const v = [...g.boundary].find((i) => second.moved[i])!;
    expect(aimGrab(g, b.targets, mirroredHalf, v)?.step).toBe(1);
    // Everything folded: nothing left to aim at.
    expect(aimGrab(g, b.targets, onTable(target.positions), v)).toBeNull();
  });

  it('notices a small flap that is still unfolded', () => {
    // A sleeve is a small part of a shirt: the overall average barely moves when it folds.
    const shirt = catalog.bundle('long-sleeve');
    const t = shirt.targets[0]!;
    const sg = shirt.geometry;
    expect(currentStep(sg, t, onTable(sg.positions))).toBe(0);
    expect(currentStep(sg, t, onTable(stepFrames(sg, t, 0).post))).toBe(1);
    expect(currentStep(sg, t, onTable(stepFrames(sg, t, 1).post))).toBe(2);
  });
});
