import { describe, expect, it } from 'vitest';
import type { BestRecord, LevelDef } from '../domain/progression/levels';
import { progressOf } from './progress';

const level = (id: string, requires: string[] = []): LevelDef => ({
  id,
  garmentId: 'g',
  profiles: ['p'],
  title: id,
  blurb: id,
  spawn: { yawDeg: 0, offset: 0 },
  requires,
});

const best = (quality: number): BestRecord => ({
  quality,
  points: quality,
  medal: 'none',
  timeMs: 1,
  profileId: 'p',
  rulesetVersion: 1,
  garmentVersion: 1,
  at: '',
});

const levels = [level('a'), level('b', ['a']), level('c', ['b'])];

describe('progressOf', () => {
  it('leads a new player into the first level', () => {
    const p = progressOf(levels, {}, false);
    expect(p).toMatchObject({ firstVisit: true, medals: 0, total: 3 });
    expect(p.continueLevel?.id).toBe('a');
  });

  it('continues at the first open level without a medal', () => {
    const p = progressOf(levels, { a: best(80) }, true);
    expect(p.firstVisit).toBe(false);
    expect(p.continueLevel?.id).toBe('b');
    expect(p.medals).toBe(1);
  });

  it('retries a level played without a medal', () => {
    const p = progressOf(levels, { a: best(40) }, true);
    expect(p.continueLevel?.id).toBe('a');
    expect(p.medals).toBe(0);
  });

  it('has nothing to continue once every level has a medal', () => {
    const p = progressOf(levels, { a: best(95), b: best(61), c: best(99) }, true);
    expect(p.continueLevel).toBeNull();
    expect(p.medals).toBe(3);
    expect(p.belowGold).toBe(1);
    expect(p.counts).toEqual({ bronze: 1, silver: 0, gold: 1, perfect: 1 });
  });

  it('only counts the best current tier of each catalogue challenge', () => {
    const p = progressOf(levels, { a: best(75), b: best(59), removed: best(100) }, true);
    expect(p.medals).toBe(1);
    expect(p.counts).toEqual({ bronze: 0, silver: 1, gold: 0, perfect: 0 });
  });
});
