import { MEDAL_THRESHOLDS, type Medal } from '../domain/scoring/types';

/** Display names of medals. */
export const MEDAL_NAME: Readonly<Record<Medal, string>> = {
  none: 'No medal',
  bronze: 'Bronze',
  silver: 'Silver',
  gold: 'Gold',
  perfect: 'Perfect',
};

/** Display thresholds from the lowest tier to the highest. */
export const MEDAL_STEPS = MEDAL_THRESHOLDS.toReversed();
