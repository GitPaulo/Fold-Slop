/**
 * Levels (challenges) and progression rules. Pure data contracts and functions.
 */
import { z } from 'zod';
import { type Medal, type Tier, medalFor } from '../scoring/types';

export const LevelDef = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  garmentId: z.string(),
  /** Permitted fold profile ids (alternatives are accepted; the best one scores). */
  profiles: z.array(z.string()).min(1),
  title: z.string().min(1),
  blurb: z.string().min(1),
  colour: z.string().optional(),
  /** Deterministic spawn perturbation for scored mode. */
  spawn: z.object({
    yawDeg: z.number().min(0).max(45),
    offset: z.number().min(0).max(0.1),
  }),
  /** Levels that need at least a bronze medal before this one unlocks. */
  requires: z.array(z.string()),
  /** Guided tutorial steps shown as overlay hints, if this is a tutorial level. */
  tutorial: z
    .array(
      z.object({
        title: z.string(),
        body: z.string(),
        /** The same instruction for touch screens, where there is no wheel or right button. */
        touchBody: z.string().optional(),
        waitFor: z.enum(['grab', 'release', 'fold', 'submit', 'none']),
      }),
    )
    .optional(),
});
export type LevelDef = z.infer<typeof LevelDef>;

export type PlayMode = 'challenge' | 'practice';

export interface BestRecord {
  readonly quality: number;
  readonly points: number;
  readonly medal: Medal;
  readonly timeMs: number;
  readonly profileId: string;
  readonly rulesetVersion: number;
  readonly garmentVersion: number;
  readonly at: string;
}

export type Bests = Readonly<Record<string, BestRecord>>;

export function isUnlocked(level: LevelDef, bests: Bests): boolean {
  return level.requires.every((id) => {
    const b = bests[id];
    return !!b && medalFor(b.quality) !== 'none';
  });
}

/** Better quality wins; equal quality → faster time wins (time is only a tie-breaker). */
export function isImprovement(prev: BestRecord | undefined, next: BestRecord): boolean {
  if (!prev) return true;
  if (next.quality !== prev.quality) return next.quality > prev.quality;
  return next.timeMs < prev.timeMs;
}

export function recordBest(
  bests: Bests,
  levelId: string,
  rec: BestRecord,
): { bests: Bests; improved: boolean } {
  const improved = isImprovement(bests[levelId], rec);
  return { bests: improved ? { ...bests, [levelId]: rec } : bests, improved };
}

export interface SpawnTransform {
  readonly yawDeg: number;
  readonly x: number;
  readonly z: number;
}

/** Deterministic spawn transform for a level and seed (hash-based, no global RNG). */
export function spawnFor(level: LevelDef, seed: number): SpawnTransform {
  let h = 2166136261 ^ seed;
  for (const c of level.id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const r = (k: number) => {
    let x = Math.imul(h ^ (k * 0x9e3779b9), 0x85ebca6b);
    x ^= x >>> 13;
    x = Math.imul(x, 0xc2b2ae35);
    x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
  };
  return {
    yawDeg: (r(1) * 2 - 1) * level.spawn.yawDeg,
    x: (r(2) * 2 - 1) * level.spawn.offset,
    z: (r(3) * 2 - 1) * level.spawn.offset,
  };
}

export const TIER_ORDER: readonly Tier[] = ['tutorial', 'everyday', 'advanced'];
