import type { Medal } from '../domain/scoring/types';

/** Display names of medals. */
export const MEDAL_NAME: Readonly<Record<Medal, string>> = {
  none: 'No medal',
  bronze: 'Bronze',
  silver: 'Silver',
  gold: 'Gold',
  perfect: 'Perfect',
};
