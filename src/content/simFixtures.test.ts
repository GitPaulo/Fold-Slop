/**
 * Scoring regression on *real* cloth: snapshots captured from the GPU solver after scripted folds
 * (tools/bench/game-probe.mjs with SNAP_DIR). Keeps the evaluator calibrated against what the
 * simulation actually produces (touching layers at the crease, rolled corners, short folds),
 * not only against idealised fixtures.
 *
 * To add one: run the probe with SNAP_DIR=tests/fixtures/sim, inspect the screenshot, then add the
 * expected band below.
 */
import { describe, expect, it } from 'vitest';
import type { ReasonCode } from '../domain/scoring/types';
import { evaluate } from '../domain/scoring/evaluate';
import { TABLE } from '../domain/table';
import { ContentCatalog } from './catalog';

interface SimFixture {
  level: string;
  positions: number[];
  motion: { p95: number; mean: number };
}

const files = import.meta.glob<SimFixture>('../../tests/fixtures/sim/*.json', {
  eager: true,
  import: 'default',
});
const catalog = ContentCatalog.load();

/** Expected quality band per fixture, from visual inspection of the captured runs. */
const EXPECTED: Record<string, { min: number; max: number }> = {
  'first-fold-0': { min: 75, max: 92 }, // good fold, one corner rolled under
  'first-fold-1': { min: 88, max: 97 },
  'first-fold-2': { min: 90, max: 100 },
  'hand-towel-0': { min: 78, max: 93 },
  'hand-towel-1': { min: 86, max: 97 },
  'hand-towel-2': { min: 60, max: 80 }, // second fold short by several cm: sloppy, still folded
};

function load(name: string) {
  const key = Object.keys(files).find((k) => k.endsWith(`/${name}.json`));
  if (!key) throw new Error(`missing fixture ${name}`);
  const f = files[key]!;
  const bundle = catalog.bundle(f.level);
  return { f, bundle, positions: new Float32Array(f.positions) };
}

function score(level: string, positions: Float32Array, motion = { p95: 0.001, mean: 0.0005 }) {
  return evaluate(catalog.bundle(level).evaluation, { generation: 1, positions, motion });
}

describe('scoring on simulated folds', () => {
  it('has an expectation for every captured fixture', () => {
    const names = Object.keys(files).map((k) => k.split('/').pop()!.replace('.json', ''));
    expect(names.sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  for (const [name, band] of Object.entries(EXPECTED)) {
    it(`${name} scores within ${band.min}–${band.max} with every step done`, () => {
      const { f, positions } = load(name);
      const r = score(f.level, positions, f.motion);
      expect(r.valid).toBe(true);
      expect(r.reasons).toEqual([]);
      expect(r.steps.every((s) => s.status === 'done')).toBe(true);
      expect(r.quality).toBeGreaterThanOrEqual(band.min);
      expect(r.quality).toBeLessThanOrEqual(band.max);
    });
  }

  it('is deterministic', () => {
    const { f, positions } = load('hand-towel-1');
    expect(score(f.level, positions)).toEqual(score(f.level, new Float32Array(positions)));
  });

  it('flags a real fold turned inside out as wrong layer order', () => {
    for (const name of ['first-fold-1', 'hand-towel-1']) {
      const { f, positions } = load(name);
      // Mirror heights about the stack's mid-plane: same footprint, layers in reverse order.
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 1; i < positions.length; i += 3) {
        lo = Math.min(lo, positions[i]!);
        hi = Math.max(hi, positions[i]!);
      }
      const flipped = new Float32Array(positions);
      for (let i = 1; i < flipped.length; i += 3) flipped[i] = lo + hi - positions[i]!;
      const r = score(f.level, flipped);
      const expected: ReasonCode = 'wrong_layer_order';
      expect(r.reasons, name).toContain(expected);
      expect(r.quality, name).toBeLessThan(60);
    }
  });

  it('refuses to score cloth that is still moving', () => {
    const { f, positions } = load('first-fold-2');
    const r = score(f.level, positions, { p95: 0.2, mean: 0.05 });
    expect(r.valid).toBe(false);
    expect(r.reasons).toContain('unsettled');
  });

  it('rejects a real fold dragged half off the table', () => {
    const { f, positions } = load('first-fold-2');
    let cx = 0;
    for (let i = 0; i < positions.length; i += 3) cx += positions[i]!;
    cx /= positions.length / 3;
    // Centre on the table edge: half the garment hangs over.
    const moved = new Float32Array(positions);
    for (let i = 0; i < moved.length; i += 3) moved[i] = moved[i]! + (TABLE.maxX - cx);
    const r = score(f.level, moved);
    expect(r.valid).toBe(false);
    expect(r.reasons).toContain('off_table');
  });
});
