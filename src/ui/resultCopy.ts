/**
 * What the results screen says. Pure, so every outcome's wording is tested in one place.
 * Short and friendly: a headline, one line on what happened and one thing to try.
 */
import {
  MEDAL_THRESHOLDS,
  WEIGHTS,
  type Medal,
  type MetricKey,
  type ReasonCode,
  type ScoreBreakdown,
} from '../domain/scoring/types';

export type Outcome = 'medal' | 'miss' | 'invalid';

export interface ResultCopy {
  readonly outcome: Outcome;
  readonly title: string;
  /** One line under the title; null when the number says it all. */
  readonly line: string | null;
  /** Card label: "Work on" for a medal, "Try this" otherwise. */
  readonly tipLabel: string;
  /** The metric the tip is about, shown with its score; null for a plain tip. */
  readonly tipMetric: MetricKey | null;
  readonly tip: string | null;
}

const MEDAL_TITLE: Readonly<Record<Exclude<Medal, 'none'>, string>> = {
  perfect: 'Perfect fold!',
  gold: 'Sharp fold!',
  silver: 'Neat fold!',
  bronze: 'Nice fold!',
};

/** Why an attempt was not scored, and how to get it scored. */
const INVALID: Partial<Record<ReasonCode, readonly [line: string, tip: string]>> = {
  off_table: [
    'Part of the cloth slid off the table.',
    'Pull it back onto the table, then press Done folding again.',
  ],
  unsettled: [
    'The cloth was still moving.',
    'Give it a moment to rest, then press Done folding again.',
  ],
  penetration: ['Part of the cloth sank into the table.', 'Start over and lay it down gently.'],
  nan: ['The cloth glitched.', 'Start over and it should behave.'],
  wrong_topology: ["This garment didn't load properly.", 'Go back to the levels and try again.'],
};

/** The next medal above `quality`, if any. */
export function nextMedal(quality: number): { medal: Medal; at: number } | null {
  let next: { medal: Medal; at: number } | null = null;
  for (const [medal, at] of MEDAL_THRESHOLDS) if (quality < at) next = { medal, at };
  return next;
}

/** The metric costing the most points: the one worth working on. */
export function weakestMetric(r: ScoreBreakdown): MetricKey {
  const keys = Object.keys(WEIGHTS) as MetricKey[];
  return keys.reduce((a, b) =>
    (1 - r.metrics[b]) * WEIGHTS[b] > (1 - r.metrics[a]) * WEIGHTS[a] ? b : a,
  );
}

export function resultCopy(r: ScoreBreakdown): ResultCopy {
  if (!r.valid) {
    const [line, tip] = INVALID[r.reasons.find((c) => INVALID[c]) ?? 'nan']!;
    return {
      outcome: 'invalid',
      title: 'Not scored',
      line,
      tipLabel: 'Try this',
      tipMetric: null,
      tip,
    };
  }

  if (r.medal === 'none') {
    if (r.reasons.includes('wrong_layer_order')) {
      return {
        outcome: 'miss',
        title: 'It went underneath',
        line: 'A layer ended up on the wrong side.',
        tipLabel: 'Try this',
        tipMetric: null,
        tip: 'Lift the edge over the top, not under.',
      };
    }
    const unfinished = r.reasons.includes('missing_fold');
    return {
      outcome: 'miss',
      title: 'Almost a fold',
      line: unfinished ? "The fold isn't finished yet." : 'A little neater gets you a medal.',
      tipLabel: 'Try this',
      tipMetric: null,
      tip:
        r.tips[0]?.message ??
        (unfinished ? 'Lift one edge and lay it on the opposite edge.' : null),
    };
  }

  const weakest = weakestMetric(r);
  const tip = r.tips.find((t) => t.metric === weakest) ?? r.tips[0];
  return {
    outcome: 'medal',
    title: MEDAL_TITLE[r.medal],
    line: null,
    tipLabel: 'Work on',
    tipMetric: tip?.metric ?? null,
    tip: tip?.message ?? null,
  };
}
