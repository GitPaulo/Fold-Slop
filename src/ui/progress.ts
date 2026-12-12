/** What the menus say about the player's progress. Pure: derived from levels and saved bests. */
import { type Bests, type LevelDef, isUnlocked } from '../domain/progression/levels';
import { medalFor } from '../domain/scoring/types';

export interface Progress {
  /** Nothing played and the lesson not finished: the menu leads with the lesson. */
  readonly firstVisit: boolean;
  /** The level "Continue" resumes: the first open level without a medal. Null when all are done. */
  readonly continueLevel: LevelDef | null;
  readonly medals: number;
  readonly total: number;
  /** Levels that are open and have no gold or better yet. */
  readonly belowGold: number;
}

export function hasMedal(bests: Bests, levelId: string): boolean {
  const b = bests[levelId];
  return !!b && medalFor(b.quality) !== 'none';
}

export function progressOf(
  levels: readonly LevelDef[],
  bests: Bests,
  tutorialDone: boolean,
): Progress {
  const medals = levels.filter((l) => hasMedal(bests, l.id)).length;
  const continueLevel = levels.find((l) => isUnlocked(l, bests) && !hasMedal(bests, l.id)) ?? null;
  const belowGold = levels.filter((l) => {
    const m = bests[l.id] ? medalFor(bests[l.id]!.quality) : 'none';
    return m !== 'gold' && m !== 'perfect';
  }).length;
  return {
    firstVisit: !tutorialDone && Object.keys(bests).length === 0,
    continueLevel,
    medals,
    total: levels.length,
    belowGold,
  };
}
