import { describe, expect, it, vi } from 'vitest';
import { ContentCatalog } from '../content/catalog';
import type { LevelBundle } from '../domain/bundle';
import { placeTarget } from '../domain/folding/fixtures';
import type { ClothSnapshot } from '../domain/scoring/evaluate';
import { LAYER_SPACING, TABLE } from '../domain/table';
import { GameSession, SETTLE } from './GameSession';
import {
  DEFAULT_SETTINGS,
  type ClothRuntime,
  type Clock,
  type HandleId,
  type MotionStats,
  type RuntimeFault,
  type SaveData,
  type SaveStore,
} from './ports';

const catalog = ContentCatalog.load();

class FakeRuntime implements ClothRuntime {
  generation = 0;
  /** Simulated seconds per wall-clock second (1 = real time, < 1 = busy GPU, 0 = stalled). */
  simRate = 1;
  private simAt = 0;
  private wallAt = 0;
  constructor(private readonly clock: Clock) {
    this.wallAt = clock.now();
  }
  get simTime() {
    const now = this.clock.now();
    this.simAt += ((now - this.wallAt) / 1000) * this.simRate;
    this.wallAt = now;
    return this.simAt;
  }
  bundle: LevelBundle | null = null;
  handles = new Set<HandleId>();
  motion: Partial<MotionStats> = { p95: 0.001, mean: 0.0005, max: 0.01 };
  /** Optional scripted motion by read count (overrides `motion`). */
  motionScript: ((read: number) => Partial<MotionStats>) | null = null;
  motionReads = 0;
  /** Positions returned by the next snapshot; defaults to a perfect fold. */
  snapshotPositions: Float32Array | null = null;
  restored: Float32Array | null = null;
  faultListener: ((f: RuntimeFault) => void) | null = null;
  calls: string[] = [];

  async load(bundle: LevelBundle) {
    this.bundle = bundle;
    this.generation++;
    this.calls.push('load');
  }
  reset() {
    this.generation++;
    this.handles.clear();
    this.calls.push('reset');
  }
  checkpoint() {
    return new Float32Array(this.bundle!.geometry.positions);
  }
  restore(p: Float32Array) {
    this.generation++;
    this.restored = p;
    this.handles.clear();
  }
  grab(id: HandleId) {
    this.handles.add(id);
  }
  moveHandle() {}
  releaseHandle(id: HandleId) {
    this.handles.delete(id);
  }
  releaseAll() {
    this.handles.clear();
  }
  async readMotion(): Promise<MotionStats> {
    const m = this.motionScript ? this.motionScript(this.motionReads) : this.motion;
    this.motionReads++;
    return { generation: this.generation, p95: 0, mean: 0, max: 0, ...m };
  }
  async readSnapshot(): Promise<ClothSnapshot> {
    const positions =
      this.snapshotPositions ??
      placeTarget(this.bundle!.targets[0]!, {
        topY: TABLE.topY,
        spacing: LAYER_SPACING,
        centre: [0, 0],
      });
    return {
      generation: this.generation,
      positions,
      motion: { p95: this.motion.p95 ?? 0, mean: this.motion.mean ?? 0 },
    };
  }
  onFault(l: (f: RuntimeFault) => void) {
    this.faultListener = l;
    return () => {
      this.faultListener = null;
    };
  }
}

class MemoryStore implements SaveStore {
  data: SaveData = { settings: DEFAULT_SETTINGS, bests: {}, tutorialDone: false };
  saves = 0;
  load() {
    return this.data;
  }
  save(d: SaveData) {
    this.data = d;
    this.saves++;
  }
}

/** Auto-advancing clock: every delay moves time forward and resolves on the next microtask. */
class TestClock implements Clock {
  t = 1_000_000;
  now() {
    return this.t;
  }
  async delay(ms: number) {
    this.t += ms;
  }
}

function setup() {
  const clock = new TestClock();
  const runtime = new FakeRuntime(clock);
  const store = new MemoryStore();
  const audio = { play: vi.fn() };
  const session = new GameSession({ runtime, content: catalog, store, clock, audio });
  return { runtime, store, clock, audio, session };
}

async function settled(session: GameSession) {
  await vi.waitFor(() => expect(['scored', 'error']).toContain(session.getView().phase));
}

const T: [number, number, number] = [0, 0.05, 0];

describe('GameSession state machine', () => {
  it('runs the happy path: loading → ready → playing → settling → scored', async () => {
    const { session, runtime, store } = setup();
    const phases: string[] = [];
    session.subscribe(() => phases.push(session.getView().phase));

    expect(await session.start('first-fold', 'challenge')).toBe(true);
    expect(session.getView().phase).toBe('ready');
    expect(session.dispatch({ type: 'grab', id: 'hand', vertex: 3, target: T })).toBe(true);
    expect(session.getView().phase).toBe('playing');
    expect(session.dispatch({ type: 'move', id: 'hand', target: T })).toBe(true);
    expect(session.dispatch({ type: 'release', id: 'hand' })).toBe(true);
    expect(session.dispatch({ type: 'submit' })).toBe(true);
    expect(session.getView().phase).toBe('settling');
    expect(runtime.handles.size).toBe(0);
    await settled(session);

    const v = session.getView();
    expect(v.phase).toBe('scored');
    expect(v.result?.valid).toBe(true);
    expect(v.result?.quality).toBeGreaterThanOrEqual(98);
    expect(v.newBest).toBe(true);
    expect(store.data.bests['first-fold']?.medal).toBe('perfect');
    expect(store.data.tutorialDone).toBe(true);
    expect(phases).toEqual(
      expect.arrayContaining(['loading', 'ready', 'playing', 'settling', 'scored']),
    );
  });

  it('rejects commands that are invalid for the current phase', async () => {
    const { session } = setup();
    expect(session.dispatch({ type: 'submit' })).toBe(false); // idle
    expect(session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T })).toBe(false);
    await session.start('first-fold', 'challenge');
    expect(session.dispatch({ type: 'submit' })).toBe(false); // ready: nothing done yet
    expect(session.dispatch({ type: 'undo' })).toBe(false); // challenge mode
    expect(session.dispatch({ type: 'move', id: 'hand', target: T })).toBe(false); // not grabbed
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    expect(session.dispatch({ type: 'grab', id: 'hand', vertex: 1, target: T })).toBe(false); // already held
    session.dispatch({ type: 'submit' });
    expect(session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T })).toBe(false); // settling
    const log = session.actionLog();
    expect(log.filter((l) => !l.accepted).length).toBeGreaterThanOrEqual(5);
  });

  it('refuses locked challenges but allows practice', async () => {
    const { session } = setup();
    expect(session.isUnlocked('pocket-square')).toBe(false);
    expect(await session.start('pocket-square', 'challenge')).toBe(false);
    expect(await session.start('pocket-square', 'practice')).toBe(true);
  });

  it('waits for the cloth to settle before scoring', async () => {
    const { session, runtime, clock } = setup();
    await session.start('first-fold', 'challenge');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    // Moving for the first 10 polls, then quiet.
    runtime.motionScript = (i) =>
      i < 10 ? { p95: 0.2, mean: 0.05 } : { p95: 0.001, mean: 0.0005 };
    const t0 = clock.now();
    session.dispatch({ type: 'submit' });
    await settled(session);
    expect(session.getView().result?.valid).toBe(true);
    const waited = clock.now() - t0;
    expect(waited).toBeGreaterThanOrEqual(10 * SETTLE.pollMs + SETTLE.quietMs);
    expect(waited).toBeLessThan(SETTLE.timeoutMs);
  });

  it('times settling in simulated time, so a busy GPU is not penalised', async () => {
    const { session, runtime, clock } = setup();
    await session.start('first-fold', 'challenge');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    // The solver runs at a fifth of real time; the cloth moves for 70 polls (8.4 s wall-clock,
    // under 2 s simulated), then rests.
    runtime.simRate = 0.2;
    runtime.motionScript = (i) =>
      i < 70 ? { p95: 0.2, mean: 0.05 } : { p95: 0.001, mean: 0.0005 };
    const t0 = clock.now();
    session.dispatch({ type: 'submit' });
    await settled(session);
    expect(session.getView().result?.valid).toBe(true);
    // Waited past the old 8 s wall-clock limit, then for 0.5 s of simulated quiet.
    expect(clock.now() - t0).toBeGreaterThanOrEqual(70 * SETTLE.pollMs + SETTLE.quietMs / 0.2);
  });

  it('gives up after the wall-clock cap if the solver stalls', async () => {
    const { session, runtime, clock } = setup();
    await session.start('first-fold', 'challenge');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    runtime.simRate = 0;
    runtime.motion = { p95: 0.2, mean: 0.05 };
    const t0 = clock.now();
    session.dispatch({ type: 'submit' });
    await settled(session);
    expect(session.getView().result?.reasons).toEqual(['unsettled']);
    expect(clock.now() - t0).toBeGreaterThanOrEqual(SETTLE.hardTimeoutMs);
    expect(clock.now() - t0).toBeLessThan(SETTLE.hardTimeoutMs + 2 * SETTLE.pollMs);
  });

  it('flags an attempt that never settles instead of scoring it', async () => {
    const { session, runtime, store } = setup();
    await session.start('first-fold', 'challenge');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    runtime.motion = { p95: 0.2, mean: 0.05 };
    session.dispatch({ type: 'submit' });
    await settled(session);
    const v = session.getView();
    expect(v.result?.valid).toBe(false);
    expect(v.result?.reasons).toEqual(['unsettled']);
    expect(store.saves).toBe(0);
    // An unscorable attempt can be continued.
    expect(session.dispatch({ type: 'continue' })).toBe(true);
    expect(session.getView().phase).toBe('playing');
  });

  it('does not count settling or the results card as folding time after Keep folding', async () => {
    const { session, runtime, clock } = setup();
    await session.start('first-fold', 'challenge');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    clock.t += 10_000;
    runtime.motion = { p95: 0.2, mean: 0.05 };
    session.dispatch({ type: 'submit' });
    await settled(session);
    expect(session.elapsedMs()).toBe(10_000);
    clock.t += 120_000; // reading the result
    expect(session.dispatch({ type: 'continue' })).toBe(true);
    expect(session.elapsedMs()).toBe(10_000);
    clock.t += 5_000;
    expect(session.elapsedMs()).toBe(15_000);
  });

  it('names the level being loaded, not the previous one', async () => {
    const { session } = setup();
    const [first, second] = catalog.levels();
    await session.start(first!.id, 'practice');
    const loading = session.start(second!.id, 'practice');
    expect(session.getView()).toMatchObject({ phase: 'loading', levelTitle: second!.title });
    await loading;
    expect(session.getView().levelTitle).toBe(second!.title);
  });

  it('discards a pending score when the player resets during settling', async () => {
    const { session, runtime } = setup();
    await session.start('first-fold', 'challenge');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    runtime.motion = { p95: 0.2, mean: 0.05 };
    session.dispatch({ type: 'submit' });
    expect(session.dispatch({ type: 'reset' })).toBe(true);
    runtime.motion = { p95: 0.001, mean: 0.0005 };
    await new Promise((r) => setTimeout(r, 20));
    expect(session.getView().phase).toBe('ready');
    expect(session.getView().result).toBeNull();
  });

  it('keeps the better personal best, using time only as a tie-breaker', async () => {
    const { session, runtime, store, clock } = setup();
    const play = async (positions: Float32Array | null, holdMs: number) => {
      await session.start('first-fold', 'challenge');
      runtime.snapshotPositions = positions;
      session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
      clock.t += holdMs;
      session.dispatch({ type: 'submit' });
      await settled(session);
      return session.getView();
    };
    const first = await play(null, 5000);
    expect(first.newBest).toBe(true);
    const slower = await play(null, 9000);
    expect(slower.newBest).toBe(false);
    const faster = await play(null, 2000);
    expect(faster.newBest).toBe(true);
    expect(store.data.bests['first-fold']!.timeMs).toBe(2000);
  });

  it('supports undo checkpoints in practice mode', async () => {
    const { session, runtime } = setup();
    await session.start('first-fold', 'practice');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    session.dispatch({ type: 'release', id: 'hand' });
    expect(session.getView().canUndo).toBe(true);
    expect(session.dispatch({ type: 'undo' })).toBe(true);
    expect(runtime.restored).not.toBeNull();
    expect(session.getView().canUndo).toBe(false);
  });

  it('auto-resets on a NaN fault and reports device loss as an error', async () => {
    const { session, runtime } = setup();
    await session.start('first-fold', 'challenge');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    runtime.faultListener!({ kind: 'nan', message: 'NaN' });
    expect(session.getView().phase).toBe('ready');
    expect(session.getView().notice).toMatch(/reset/);
    runtime.faultListener!({ kind: 'device-lost', message: 'GPU device lost' });
    expect(session.getView().phase).toBe('error');
    expect(session.getView().error).toBe('GPU device lost');
    // The lost device can't be reused: retrying is refused and only a reload helps.
    expect(session.getView().deviceLost).toBe(true);
    expect(await session.retry()).toBe(false);
    expect(await session.start('first-fold', 'practice')).toBe(false);
    expect(session.getView().phase).toBe('error');
  });

  it('keeps the result on screen and respawns the cloth on a NaN after scoring', async () => {
    const { session, runtime } = setup();
    await session.start('first-fold', 'practice');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    session.dispatch({ type: 'submit' });
    await settled(session);
    runtime.calls.length = 0;
    runtime.faultListener!({ kind: 'nan', message: 'NaN' });
    expect(session.getView()).toMatchObject({ phase: 'scored', canUndo: false });
    expect(session.getView().result?.valid).toBe(true);
    expect(session.getView().notice).toMatch(/glitched/);
    expect(runtime.calls).toEqual(['reset']);
  });

  it('respawns the cloth quietly on a NaN behind the menus', async () => {
    const { session, runtime } = setup();
    await session.start('first-fold', 'practice');
    session.exitToMenu();
    runtime.calls.length = 0;
    runtime.faultListener!({ kind: 'nan', message: 'NaN' });
    expect(session.getView()).toMatchObject({ phase: 'idle', notice: null, error: null });
    expect(runtime.calls).toEqual(['reset']);
  });

  it('scores a NaN while settling as not scored, then respawns the cloth', async () => {
    const { session, runtime } = setup();
    await session.start('first-fold', 'practice');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    session.dispatch({ type: 'submit' });
    runtime.snapshotPositions = new Float32Array(runtime.bundle!.geometry.vertexCount * 3).fill(
      NaN,
    );
    runtime.calls.length = 0;
    runtime.faultListener!({ kind: 'nan', message: 'NaN' });
    await settled(session);
    const v = session.getView();
    expect(v.phase).toBe('scored');
    expect(v.result).toMatchObject({ valid: false, reasons: ['nan'] });
    expect(runtime.calls).toEqual(['reset']);
  });

  it('ignores a NaN from the outgoing garment while loading', async () => {
    const { session, runtime } = setup();
    const loading = session.start('first-fold', 'challenge');
    runtime.faultListener!({ kind: 'nan', message: 'NaN' });
    expect(session.getView().phase).toBe('loading');
    expect(await loading).toBe(true);
    expect(session.getView().phase).toBe('ready');
  });

  it('does not record a best on a level locked by erasing progress mid-attempt', async () => {
    const { session, store } = setup();
    await session.start('first-fold', 'challenge');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    session.dispatch({ type: 'submit' });
    await settled(session);
    expect(await session.start('pocket-square', 'challenge')).toBe(true);
    session.resetProgress();
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    session.dispatch({ type: 'submit' });
    await settled(session);
    expect(session.getView().result?.valid).toBe(true);
    expect(session.getView().newBest).toBe(false);
    expect(store.data.bests).toEqual({});
  });

  it('keeps a skipped lesson closed on Start over, until the level is started again', async () => {
    const { session } = setup();
    await session.start('first-fold', 'challenge');
    while (session.getView().tutorialStep !== null) session.tutorialNext(); // Skip lesson
    session.dispatch({ type: 'reset' });
    expect(session.getView().tutorialStep).toBeNull();
    await session.start('first-fold', 'challenge');
    expect(session.getView().tutorialStep).toBe(0);
  });

  it('shows an unfinished lesson again on Start over', async () => {
    const { session } = setup();
    await session.start('first-fold', 'challenge');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    expect(session.getView().tutorialStep).toBe(1);
    session.dispatch({ type: 'reset' });
    expect(session.getView().tutorialStep).toBe(0);
  });

  it('walks the tutorial steps from player actions', async () => {
    const { session } = setup();
    await session.start('first-fold', 'challenge');
    expect(session.getView().tutorialStep).toBe(0);
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    expect(session.getView().tutorialStep).toBe(1);
    session.dispatch({ type: 'release', id: 'hand' });
    expect(session.getView().tutorialStep).toBe(2);
    session.tutorialNext();
    expect(session.getView().tutorialStep).toBe(3);
  });

  it('unlocks the next level after a medal', async () => {
    const { session } = setup();
    await session.start('first-fold', 'challenge');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    session.dispatch({ type: 'submit' });
    await settled(session);
    expect(session.nextLevelId()).toBe('pocket-square');
  });

  it('times only the active folding, from first grab to submit', async () => {
    const { session, clock } = setup();
    await session.start('first-fold', 'challenge');
    clock.t += 10_000; // idle before the first grab is free
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    clock.t += 4_000;
    session.dispatch({ type: 'submit' });
    await settled(session);
    expect(session.elapsedMs()).toBe(4_000);
  });
});

describe('GameSession pause', () => {
  it('pauses only while folding', async () => {
    const { session } = setup();
    expect(session.pause()).toBe(false);
    await session.start('first-fold', 'challenge');
    expect(session.pause()).toBe(true);
    expect(session.getView().paused).toBe(true);
    expect(session.pause()).toBe(false);
    expect(session.resume()).toBe(true);
    expect(session.getView().paused).toBe(false);
  });

  it('lets go of the cloth when pausing', async () => {
    const { session, runtime } = setup();
    await session.start('first-fold', 'practice');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    session.dispatch({ type: 'grab', id: 'pin-0', vertex: 1, target: T });
    session.pause();
    expect(session.getView().handles).toEqual([]);
    expect(runtime.handles.size).toBe(0);
  });

  it('refuses cloth commands while paused but still starts over', async () => {
    const { session } = setup();
    await session.start('first-fold', 'practice');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    session.pause();
    expect(session.dispatch({ type: 'move', id: 'hand', target: T })).toBe(false);
    expect(session.dispatch({ type: 'submit' })).toBe(false);
    expect(session.dispatch({ type: 'undo' })).toBe(false);
    expect(session.dispatch({ type: 'grab', id: 'pin-0', vertex: 1, target: T })).toBe(false);
    expect(session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T })).toBe(false);
    expect(session.dispatch({ type: 'reset' })).toBe(true);
    expect(session.getView()).toMatchObject({ phase: 'ready', paused: false });
  });

  it('leaves paused time out of the attempt time', async () => {
    const { session, clock } = setup();
    await session.start('first-fold', 'challenge');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    clock.t += 2_000;
    session.pause();
    clock.t += 30_000;
    expect(session.elapsedMs()).toBe(2_000);
    session.resume();
    clock.t += 1_000;
    session.dispatch({ type: 'submit' });
    await settled(session);
    expect(session.elapsedMs()).toBe(3_000);
  });

  it('does not count a pause taken before the first grab', async () => {
    const { session, clock } = setup();
    await session.start('first-fold', 'challenge');
    session.pause();
    clock.t += 5_000;
    session.resume();
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    clock.t += 1_500;
    expect(session.elapsedMs()).toBe(1_500);
  });

  it('does not carry paused time across a NaN auto-reset', async () => {
    const { session, clock, runtime, store } = setup();
    await session.start('first-fold', 'challenge');
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    clock.t += 1_000;
    session.pause();
    clock.t += 60_000;
    session.resume();
    runtime.faultListener!({ kind: 'nan', message: 'NaN' });
    expect(session.getView()).toMatchObject({ phase: 'ready', startedAt: null, paused: false });
    session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: T });
    clock.t += 10_000;
    session.dispatch({ type: 'submit' });
    await settled(session);
    expect(session.elapsedMs()).toBe(10_000);
    expect(store.data.bests['first-fold']?.timeMs).toBe(10_000);
  });

  it('clears the pause when leaving the level', async () => {
    const { session } = setup();
    await session.start('first-fold', 'challenge');
    session.pause();
    session.exitToMenu();
    expect(session.getView().paused).toBe(false);
  });
});
