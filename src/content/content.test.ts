/**
 * Content gate: every garment and level must pass these before entering the catalogue.
 * Geometry fingerprints are snapshotted so generator or manifest changes are deliberate
 * (bump the garment `version` when geometry changes, then update the snapshot).
 */
import { describe, expect, it } from 'vitest';
import { placeTarget, partialTarget } from '../domain/folding/fixtures';
import { isReordered } from '../domain/folding/folds';
import { geometryFingerprint } from '../domain/garment/mesh';
import { validateGeometry } from '../domain/garment/validate';
import { evaluate } from '../domain/scoring/evaluate';
import { LAYER_SPACING, TABLE } from '../domain/table';
import { ContentCatalog, ContentError } from './catalog';

const catalog = ContentCatalog.load();
const snapshotOf = (positions: Float32Array) => ({
  generation: 1,
  positions,
  motion: { p95: 0.001, mean: 0.0005 },
});

describe('content catalogue', () => {
  it('loads every manifest and level', () => {
    expect(catalog.garments.size).toBeGreaterThan(0);
    expect(catalog.levels().length).toBeGreaterThan(0);
  });

  it('rejects malformed manifests with a readable error', () => {
    expect(() => ContentCatalog.load({ 'bad.json': { format: 1, id: 'Bad Id' } }, [])).toThrow(
      ContentError,
    );
    try {
      ContentCatalog.load({ 'bad.json': { format: 1, id: 'Bad Id' } }, []);
    } catch (e) {
      expect((e as ContentError).problems[0]).toMatch(/bad\.json/);
    }
  });

  it('rejects levels that reference unknown garments, profiles or later levels', () => {
    const level = {
      id: 'x',
      garmentId: 'nope',
      profiles: ['p'],
      title: 't',
      blurb: 'b',
      spawn: { yawDeg: 0, offset: 0 },
      requires: ['later'],
    };
    expect(() => ContentCatalog.load({}, [level])).toThrow(
      /unknown garment nope[\s\S]*not an earlier level/,
    );
  });
});

describe.each([...catalog.garments.values()].map((g) => [g.id, g] as const))(
  'garment %s',
  (_id, manifest) => {
    const levelId = catalog.levels().find((l) => l.garmentId === manifest.id)?.id;

    it('generates valid simulation geometry within budget', () => {
      const bundle = catalog.bundle(levelId!);
      const report = validateGeometry(bundle.geometry);
      expect(report.issues).toEqual([]);
    });

    it('has a stable geometry fingerprint', () => {
      expect(geometryFingerprint(catalog.bundle(levelId!).geometry)).toMatchSnapshot();
    });

    it('is used by at least one level', () => {
      expect(levelId).toBeDefined();
    });

    describe.each(manifest.profiles.map((p) => [p.id, p] as const))(
      'profile %s',
      (profileId, profile) => {
        const bundle = catalog.bundle(levelId!);
        const ctx = {
          ...bundle.evaluation,
          targets: bundle.targets.filter((t) => t.profileId === profileId),
        };
        // Profiles not used by the first level of this garment are compiled ad hoc.
        const targets =
          ctx.targets.length > 0
            ? ctx.targets
            : ContentCatalog.load()
                .bundle(
                  catalog
                    .levels()
                    .find((l) => l.garmentId === manifest.id && l.profiles.includes(profileId))
                    ?.id ?? levelId!,
                )
                .targets.filter((t) => t.profileId === profileId);
        const full = { ...ctx, targets };
        const place = (positions: Parameters<typeof placeTarget>[0], insideOut = false) =>
          placeTarget(positions, {
            topY: TABLE.topY,
            spacing: LAYER_SPACING,
            centre: [0, 0],
            insideOut,
          });

        it('every fold step moves cloth and creates stacked layers', () => {
          expect(targets.length).toBeGreaterThan(0);
          for (const t of targets)
            for (const s of t.steps) {
              expect(s.movedCount, s.label).toBeGreaterThan(0);
              expect(s.upper.length, s.label).toBeGreaterThan(10);
            }
        });

        it('folds into a realistic stack (no more than 6 sheets thick)', () => {
          for (const t of targets) {
            expect(t.stackDepth, t.variant).toBeGreaterThanOrEqual(2);
            expect(t.stackDepth, t.variant).toBeLessThanOrEqual(6);
          }
        });

        it('every variant scores perfect against itself', () => {
          for (const t of targets) {
            const r = evaluate(full, snapshotOf(place(t)));
            expect(r.reasons, t.variant).toEqual([]);
            expect(r.steps.every((s) => s.status === 'done')).toBe(true);
            if (isReordered(t)) {
              // Same shape, steps done in another order: a gold fold with a tip, not a fail. When
              // the authored order explains the layers just as well (folds that do not overlap),
              // it wins and there is nothing to point out.
              expect(r.quality, t.variant).toBeGreaterThanOrEqual(90);
              const tipped = r.tips.some((tip) => tip.message.includes('different order'));
              expect(tipped, t.variant).toBe(r.variant !== null && r.variant.includes('order'));
            } else expect(r.quality, t.variant).toBeGreaterThanOrEqual(98);
          }
        });

        it('unfolded, inside-out and partial folds are capped below bronze', () => {
          const flat = new Float32Array(bundle.geometry.positions);
          for (let i = 1; i < flat.length; i += 3) flat[i] = 0.002;
          expect(evaluate(full, snapshotOf(flat)).quality).toBeLessThan(60);
          for (const t of targets)
            expect(evaluate(full, snapshotOf(place(t, true))).quality, t.variant).toBeLessThan(60);
          for (let k = 1; k < profile.steps.length; k++) {
            const partial = partialTarget(
              bundle.geometry,
              profile.steps,
              k,
              bundle.fabric.thickness,
            );
            const r = evaluate(full, snapshotOf(place(partial)));
            expect(r.quality, `after ${k} step(s)`).toBeLessThan(60);
            expect(r.steps[k]?.status, `after ${k} step(s)`).toBe('incomplete');
          }
        });
      },
    );
  },
);
