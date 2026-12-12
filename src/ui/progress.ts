/** What the menus say about the player's progress. Pure: derived from levels and saved bests. */
import { type Bests, type LevelDef, isUnlocked } from '../domain/progression/levels';
import { medalFor, type Medal } from '../domain/scoring/types';

export interface Progress {
  /** Nothing played and the lesson not finished: the menu leads with the lesson. */
  readonly firstVisit: boolean;
  /** The level "Continue" resumes: the first open level without a medal. Null when all are done. */
  readonly continueLevel: LevelDef | null;
  readonly medals: number;
  readonly counts: Readonly<Record<Exclude<Medal, 'none'>, number>>;
  readonly total: number;
  /** Levels with no gold or better yet. */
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
  const counts = { bronze: 0, silver: 0, gold: 0, perfect: 0 };
  for (const level of levels) {
    const record = bests[level.id];
    const medal = record ? medalFor(record.quality) : 'none';
    if (medal !== 'none') counts[medal]++;
  }
  const medals = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const continueLevel = levels.find((l) => isUnlocked(l, bests) && !hasMedal(bests, l.id)) ?? null;
  const belowGold = levels.length - counts.gold - counts.perfect;
  return {
    firstVisit: !tutorialDone && Object.keys(bests).length === 0,
    continueLevel,
    medals,
    counts,
    total: levels.length,
    belowGold,
  };
}
