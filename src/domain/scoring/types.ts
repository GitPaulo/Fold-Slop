export const RULESET_VERSION = 1;

export type MetricKey = 'alignment' | 'foldOrder' | 'compactness' | 'neatness' | 'placement';

/** Metric weights (sum to 1). */
export const WEIGHTS: Readonly<Record<MetricKey, number>> = {
  alignment: 0.35,
  foldOrder: 0.25,
  compactness: 0.2,
  neatness: 0.15,
  placement: 0.05,
};

export const METRIC_LABELS: Readonly<Record<MetricKey, string>> = {
  alignment: 'Edge alignment',
  foldOrder: 'Fold order',
  compactness: 'Footprint',
  neatness: 'Neatness',
  placement: 'Placement',
};

export type Medal = 'none' | 'bronze' | 'silver' | 'gold' | 'perfect';
export const MEDAL_THRESHOLDS: readonly [Exclude<Medal, 'none'>, number][] = [
  ['perfect', 98],
  ['gold', 90],
  ['silver', 75],
  ['bronze', 60],
];
/** Quality ceiling when an essential fold is missing or a layer is on the wrong side. */
export const FOLD_CAP = 59;

export type Tier = 'tutorial' | 'everyday' | 'advanced';
export const BASE_POINTS: Readonly<Record<Tier, number>> = {
  tutorial: 100,
  everyday: 150,
  advanced: 200,
};

export type ReasonCode =
  | 'nan'
  | 'wrong_topology'
  | 'off_table'
  | 'penetration'
  | 'unsettled'
  | 'missing_fold'
  | 'wrong_layer_order';

export const INVALID_REASONS: readonly ReasonCode[] = [
  'nan',
  'wrong_topology',
  'off_table',
  'penetration',
  'unsettled',
];

export interface Tip {
  readonly metric: MetricKey;
  readonly message: string;
}

export interface StepScore {
  readonly label: string;
  readonly score: number;
  readonly status: 'done' | 'incomplete' | 'reversed';
}

export interface ScoreBreakdown {
  readonly valid: boolean;
  readonly quality: number;
  readonly points: number;
  readonly medal: Medal;
  readonly metrics: Readonly<Record<MetricKey, number>>;
  readonly profileId: string | null;
  readonly profileName: string | null;
  readonly variant: string | null;
  readonly rulesetVersion: number;
  readonly reasons: readonly ReasonCode[];
  readonly tips: readonly Tip[];
  readonly steps: readonly StepScore[];
}

export function medalFor(quality: number): Medal {
  for (const [medal, min] of MEDAL_THRESHOLDS) if (quality >= min) return medal;
  return 'none';
}
