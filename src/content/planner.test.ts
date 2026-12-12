import { describe, expect, it } from 'vitest';
import { ContentCatalog } from './catalog';
import { planCarry, planTidy, stepFrames, toWorld } from '../domain/folding/planner';

const catalog = ContentCatalog.load();

function transform(src: Float32Array, yawDeg: number, ox: number, oz: number, y = 0.004) {
  const out = new Float32Array(src.length);
  const c = Math.cos((yawDeg * Math.PI) / 180);
  const s = Math.sin((yawDeg * Math.PI) / 180);
  for (let i = 0; i < src.length; i += 3) {
    out[i] = c * src[i]! - s * src[i + 2]! + ox;
    out[i + 1] = y + src[i + 1]!;
    out[i + 2] = s * src[i]! + c * src[i + 2]! + oz;
  }
  return out;
}

describe('fold planner', () => {
  const b = catalog.bundle('first-fold');
  const target = b.targets[0]!;

  it('grabs the middle of the moving edge and lays it where the fold puts it', () => {
    const frames = stepFrames(b.geometry, target, 0);
    const actual = transform(b.geometry.positions, 25, 0.05, -0.03);
    const plan = planCarry(frames, actual);
    const v = plan.vertex;
    // Handkerchief "half": the right half (x > 0) folds over; the grab is at the right edge middle.
    expect(b.geometry.positions[v * 3]!).toBeCloseTo(0.16, 2);
    expect(Math.abs(b.geometry.positions[v * 3 + 2]!)).toBeLessThan(0.03);
    const end = plan.path[plan.path.length - 1]!;
    const expected = transform(target.positions, 25, 0.05, -0.03, 0);
    expect(end[0]).toBeCloseTo(expected[v * 3]!, 3);
    expect(end[2]).toBeCloseTo(expected[v * 3 + 2]!, 3);
    // The path arcs above the table.
    expect(Math.max(...plan.path.map((p) => p[1]))).toBeGreaterThan(0.05);
    expect(plan.fit.theta).toBeCloseTo((25 * Math.PI) / 180, 3);
  });

  it('finds nothing to tidy on a perfect fold and the worst corner on a sloppy one', () => {
    const frames = stepFrames(b.geometry, target, 0);
    const actual = transform(b.geometry.positions, -10, 0, 0.02);
    const { fit } = planCarry(frames, actual);
    const perfect = new Float32Array(actual.length);
    for (let i = 0; i < b.geometry.vertexCount; i++) {
      const [x, z] = toWorld(fit, frames.post[i * 3]!, frames.post[i * 3 + 2]!);
      perfect[i * 3] = x;
      perfect[i * 3 + 1] = frames.post[i * 3 + 1]!;
      perfect[i * 3 + 2] = z;
    }
    expect(planTidy(b.geometry, frames, fit, perfect)).toBeNull();
    const corner = b.geometry.landmarks['top-right']!;
    const sloppy = new Float32Array(perfect);
    sloppy[corner * 3] = sloppy[corner * 3]! + 0.05;
    // It straightens that corner holding the cloth one row inside it, so only the top layer moves.
    const tidy = planTidy(b.geometry, frames, fit, sloppy)!;
    const rest = b.geometry.positions;
    const v = tidy.vertex;
    expect(b.geometry.boundary).not.toContain(v);
    expect(
      Math.hypot(rest[v * 3]! - rest[corner * 3]!, rest[v * 3 + 2]! - rest[corner * 3 + 2]!),
    ).toBeLessThan(2 * b.geometry.edgeLength);
    const [tx, tz] = toWorld(fit, frames.post[v * 3]!, frames.post[v * 3 + 2]!);
    const end = tidy.path[tidy.path.length - 1]!;
    expect(Math.hypot(end[0] - tx, end[2] - tz)).toBeLessThan(1e-6);
  });

  it('only tidies vertices a player could grab (uppermost at their spot)', () => {
    const t = catalog.bundle('hand-towel');
    const tg = t.targets[0]!;
    const frames = stepFrames(t.geometry, tg, 1);
    const buried = [...t.geometry.boundary].find((v) => frames.moved[v] && !frames.exposed[v]);
    expect(buried).toBeDefined();
    const { fit } = planCarry(frames, frames.pre);
    const actual = new Float32Array(frames.post);
    actual[buried! * 3] = actual[buried! * 3]! + 0.06;
    const tidy = planTidy(t.geometry, frames, fit, actual);
    expect(tidy?.vertex).not.toBe(buried);
  });

  it('plans every step of a multi-step profile', () => {
    const t = catalog.bundle('hand-towel');
    const tg = t.targets[0]!;
    for (let k = 0; k < tg.steps.length; k++) {
      const frames = stepFrames(t.geometry, tg, k);
      expect(frames.moved.some((m) => m === 1)).toBe(true);
      const plan = planCarry(frames, transform(frames.pre, 0, 0, 0, 0));
      expect(frames.moved[plan.vertex]).toBe(1);
    }
  });
});
