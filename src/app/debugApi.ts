/**
 * `window.__foldslop` (only with `?debug`): scripted play for end-to-end GPU tests, calibration
 * and bug reports. Everything goes through the same session commands a player would issue.
 */
import { countTriangleIntersections } from 'nedo-web-sim/testing';
import type { PlayMode } from '../domain/progression/levels';
import { planCarry, planTidy, stepFrames } from '../domain/folding/planner';
import type { Game } from './createGame';

const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface AutoFoldOptions {
  /** Max tidy moves per step (corner corrections). */
  readonly tidy?: number;
  /** Milliseconds between carry waypoints. */
  readonly waypointMs?: number;
  /** Target index (symmetric variant) to fold towards. */
  readonly target?: number;
  /** Count self-intersections after every move (slow; for diagnosis). */
  readonly check?: boolean;
}

export function installDebugApi(game: Game) {
  const { session, runtime, stage } = game;

  async function waitPhase(phases: readonly string[], timeoutMs = 30000) {
    const t0 = performance.now();
    while (!phases.includes(session.getView().phase)) {
      if (performance.now() - t0 > timeoutMs)
        throw new Error(
          `timed out waiting for ${phases.join('|')} (phase ${session.getView().phase})`,
        );
      await sleep(50);
    }
    return session.getView();
  }

  /** Wait for a fresh readback so the CPU proxy reflects the latest cloth state. */
  async function freshPositions(): Promise<Float32Array> {
    for (let i = 0; i < 3; i++) await frame();
    return runtime.checkpoint() ?? new Float32Array(0);
  }

  async function carry(
    vertex: number,
    path: readonly (readonly [number, number, number])[],
    waypointMs: number,
  ) {
    const first = path[0]!;
    if (
      !session.dispatch({
        type: 'grab',
        id: 'hand',
        vertex,
        target: [first[0], first[1], first[2]],
      })
    )
      throw new Error(`grab rejected in phase ${session.getView().phase}`);
    for (const p of path) {
      session.dispatch({ type: 'move', id: 'hand', target: [p[0], p[1], p[2]] });
      await sleep(waypointMs);
    }
    // Let the speed-limited hand arrive, then let the cloth drape before letting go.
    const end = path[path.length - 1]!;
    const t0 = performance.now();
    for (;;) {
      const h = runtime.handlePosition('hand');
      if (!h || Math.hypot(h.x - end[0], h.y - end[1], h.z - end[2]) < 0.002) break;
      if (performance.now() - t0 > 3000) break;
      await frame();
    }
    await sleep(350);
    session.dispatch({ type: 'release', id: 'hand' });
    await sleep(250);
  }

  async function autoFold(opts: AutoFoldOptions = {}) {
    const bundle = session.currentBundle();
    if (!bundle) throw new Error('no level loaded');
    const target = bundle.targets[opts.target ?? 0]!;
    const waypointMs = opts.waypointMs ?? 22;
    const log: { step: number; vertex: number; tidies: number; intersections: number[] }[] = [];
    const check = async () => (opts.check ? await api.intersections() : -1);
    for (let k = 0; k < target.steps.length; k++) {
      const frames = stepFrames(bundle.geometry, target, k);
      const plan = planCarry(frames, await freshPositions());
      await carry(plan.vertex, plan.path, waypointMs);
      const ix = [await check()];
      let tidies = 0;
      for (; tidies < (opts.tidy ?? 3); tidies++) {
        const t = planTidy(bundle.geometry, frames, plan.fit, await freshPositions());
        if (!t) break;
        await carry(t.vertex, t.path, waypointMs);
        ix.push(await check());
      }
      log.push({ step: k, vertex: plan.vertex, tidies, intersections: ix });
    }
    return log;
  }

  const api = {
    game,
    view: () => session.getView(),
    levels: () => session.levels().map((l) => l.id),
    async start(levelId: string, mode: PlayMode = 'challenge') {
      if (!(await session.start(levelId, mode))) throw new Error(`could not start ${levelId}`);
      // Let the cloth come to rest on the table after spawning.
      await sleep(600);
      return session.getView();
    },
    autoFold,
    setQuality: (quality: 'performance' | 'balanced' | 'quality') =>
      session.updateSettings({ quality }),
    async submit() {
      if (!session.dispatch({ type: 'submit' }))
        throw new Error(`submit rejected in ${session.getView().phase}`);
      const v = await waitPhase(['scored', 'error']);
      return v.result;
    },
    reset: () => session.dispatch({ type: 'reset' }),
    async intersections() {
      const bundle = session.currentBundle();
      if (!bundle) return -1;
      const snap = await runtime.readSnapshot();
      return countTriangleIntersections(snap.positions, bundle.geometry.triangles);
    },
    async hasNaN() {
      const snap = await runtime.readSnapshot();
      return snap.positions.some((x) => !Number.isFinite(x));
    },
    snapshot: () => runtime.readSnapshot(),
    motion: () => runtime.readMotion(),
    diagnostics: () => runtime.readDiagnostics(),
    frameStats: () => stage.frameStats(),
    resetFrameStats: () => {
      stage.frameTimes.length = 0;
    },
    info: () => ({
      precision: runtime.precision,
      vertices: runtime.loadedVertexCount,
      simTime: runtime.simTime,
      generation: runtime.generation,
    }),
    actionLog: () => session.actionLog(),
    waitPhase,
  };
  const w = window as unknown as { __foldslop?: typeof api };
  w.__foldslop = api;
  return {
    api,
    uninstall: () => {
      if (w.__foldslop === api) delete w.__foldslop;
    },
  };
}
