/**
 * Playability gate for every level, checked without a GPU:
 *  - every spawn the level can produce lies fully on the table, with room to grab the edges;
 *  - the fold planner (used by scripted GPU checks and future hints) can carry out every step,
 *    and an exact execution leaves nothing to tidy.
 */
import { describe, expect, it } from 'vitest';
import { planCarry, planTidy, stepFrames, toWorld } from '../domain/folding/planner';
import { spawnFor } from '../domain/progression/levels';
import { TABLE } from '../domain/table';
import { ContentCatalog } from './catalog';

const catalog = ContentCatalog.load();
/** Free table around a spawned garment, so edges are not hanging and can be grabbed. */
const EDGE_MARGIN = 0.02;

describe.each(catalog.levels().map((l) => [l.id, l] as const))('level %s', (_id, level) => {
  const bundle = catalog.bundle(level.id);
  const g = bundle.geometry;

  it('always spawns fully on the table', () => {
    // Extreme corners of the spawn parameter space, plus many seeds.
    const spawns = Array.from({ length: 300 }, (_, s) => spawnFor(level, s));
    for (const yaw of [-level.spawn.yawDeg, level.spawn.yawDeg])
      for (const x of [-level.spawn.offset, level.spawn.offset])
        for (const z of [-level.spawn.offset, level.spawn.offset])
          spawns.push({ yawDeg: yaw, x, z });
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const sp of spawns) {
      const c = Math.cos((sp.yawDeg * Math.PI) / 180);
      const s = Math.sin((sp.yawDeg * Math.PI) / 180);
      for (let i = 0; i < g.vertexCount; i++) {
        const x0 = g.positions[i * 3]!;
        const z0 = g.positions[i * 3 + 2]!;
        const x = c * x0 - s * z0 + TABLE.zone.x + sp.x;
        const z = s * x0 + c * z0 + TABLE.zone.z + sp.z;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }
    }
    expect({ minX, maxX, minZ, maxZ }).toEqual({
      minX: expect.toSatisfy((v: number) => v >= TABLE.minX + EDGE_MARGIN) as number,
      maxX: expect.toSatisfy((v: number) => v <= TABLE.maxX - EDGE_MARGIN) as number,
      minZ: expect.toSatisfy((v: number) => v >= TABLE.minZ + EDGE_MARGIN) as number,
      maxZ: expect.toSatisfy((v: number) => v <= TABLE.maxZ - EDGE_MARGIN) as number,
    });
  });

  it('can be folded step by step by the planner', () => {
    for (const profileId of level.profiles) {
      const target = bundle.targets.find((t) => t.profileId === profileId)!;
      for (let k = 0; k < target.steps.length; k++) {
        const frames = stepFrames(g, target, k);
        // Cloth lying exactly in the expected pre-step state, rotated and shifted on the table.
        const actual = new Float32Array(frames.pre.length);
        const yaw = 0.2;
        for (let i = 0; i < actual.length; i += 3) {
          actual[i] = Math.cos(yaw) * frames.pre[i]! - Math.sin(yaw) * frames.pre[i + 2]! + 0.03;
          actual[i + 1] = frames.pre[i + 1]!;
          actual[i + 2] = Math.sin(yaw) * frames.pre[i]! + Math.cos(yaw) * frames.pre[i + 2]!;
        }
        const plan = planCarry(frames, actual);
        expect(frames.moved[plan.vertex], `step ${k}`).toBe(1);
        expect(plan.path.length).toBeGreaterThan(5);
        // The carry ends on the table, inside the reachable area.
        const end = plan.path[plan.path.length - 1]!;
        expect(Math.abs(end[0])).toBeLessThan(TABLE.maxX);
        expect(Math.abs(end[2])).toBeLessThan(TABLE.maxZ);
        // Executing the step exactly leaves nothing to tidy.
        const done = new Float32Array(actual);
        for (let i = 0; i < g.vertexCount; i++) {
          const [x, z] = toWorld(plan.fit, frames.post[i * 3]!, frames.post[i * 3 + 2]!);
          done[i * 3] = x;
          done[i * 3 + 1] = frames.post[i * 3 + 1]!;
          done[i * 3 + 2] = z;
        }
        expect(planTidy(g, frames, plan.fit, done), `step ${k}`).toBeNull();
      }
    }
  });
});
