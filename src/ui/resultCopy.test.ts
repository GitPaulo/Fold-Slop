import { describe, expect, it } from 'vitest';
import type { ScoreBreakdown } from '../domain/scoring/types';
import { nextMedal, resultCopy, weakestMetric } from './resultCopy';

const base: ScoreBreakdown = {
  valid: true,
  quality: 92,
  points: 92,
  medal: 'gold',
  metrics: { alignment: 0.84, foldOrder: 1, compactness: 0.95, neatness: 0.9, placement: 0.5 },
  profileId: 'half',
  profileName: 'Fold in half',
  variant: null,
  rulesetVersion: 1,
  reasons: [],
  tips: [
    { metric: 'placement', message: 'Fold nearer the middle of the table.' },
    { metric: 'alignment', message: 'Line up the top-left corner: it is 1 cm off.' },
  ],
  steps: [],
};

describe('resultCopy', () => {
  it('praises a medal and points at the costliest metric', () => {
    const c = resultCopy(base);
    expect(c).toMatchObject({ outcome: 'medal', title: 'Sharp fold!', tipLabel: 'Work on' });
    // Alignment loses 0.16 * 0.35; placement 0.5 * 0.05. Alignment costs more.
    expect(c.tipMetric).toBe('alignment');
    expect(c.tip).toMatch(/top-left corner/);
  });

  it('explains an unfinished fold', () => {
    const c = resultCopy({
      ...base,
      quality: 41,
      medal: 'none',
      reasons: ['missing_fold'],
      tips: [],
    });
    expect(c).toMatchObject({ outcome: 'miss', title: 'Almost a fold', tipLabel: 'Try this' });
    expect(c.tip).toBe('Lift one edge and lay it on the opposite edge.');
  });

  it('names a fold that went under', () => {
    const c = resultCopy({ ...base, quality: 59, medal: 'none', reasons: ['wrong_layer_order'] });
    expect(c.title).toBe('It went underneath');
  });

  it('says how to get an unscored fold scored', () => {
    const c = resultCopy({ ...base, valid: false, medal: 'none', reasons: ['off_table'] });
    expect(c).toMatchObject({ outcome: 'invalid', title: 'Not scored' });
    expect(c.tip).toMatch(/back onto the table/);
  });

  it('never joins words with a middle dot', () => {
    for (const r of [base, { ...base, valid: false, reasons: ['unsettled' as const] }]) {
      const c = resultCopy(r);
      expect(JSON.stringify(c)).not.toContain('·');
    }
  });
});

describe('nextMedal', () => {
  it('names the next medal up', () => {
    expect(nextMedal(41)).toEqual({ medal: 'bronze', at: 60 });
    expect(nextMedal(92)).toEqual({ medal: 'perfect', at: 98 });
    expect(nextMedal(99)).toBeNull();
  });
});

describe('weakestMetric', () => {
  it('weights the shortfall', () => {
    expect(weakestMetric(base)).toBe('alignment');
  });
});
