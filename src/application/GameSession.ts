/**
 * GameSession: the single owner of game state.
 *
 * Explicit state machine: idle → loading → ready → playing → settling → scored → (retry | next |
 * menu), plus error. Commands that are invalid for the current phase are rejected (return false).
 * High-frequency cloth state stays in the runtime; the UI observes small immutable view
 * snapshots via subscribe/getView (useSyncExternalStore-compatible).
 */
import type { ContentRepository, LevelBundle } from '../domain/bundle';
import {
  type BestRecord,
  type LevelDef,
  type PlayMode,
  isUnlocked,
  recordBest,
  spawnFor,
} from '../domain/progression/levels';
import { evaluate as defaultEvaluate } from '../domain/scoring/evaluate';
import type { ScoreBreakdown } from '../domain/scoring/types';
import type {
  AudioPort,
  ClothRuntime,
  Clock,
  HandleId,
  RuntimeFault,
  SaveData,
  SaveStore,
  Settings,
  Vec3,
} from './ports';

export type Phase = 'idle' | 'loading' | 'ready' | 'playing' | 'settling' | 'scored' | 'error';

export type Command =
  | { readonly type: 'grab'; readonly id: HandleId; readonly vertex: number; readonly target: Vec3 }
  | { readonly type: 'move'; readonly id: HandleId; readonly target: Vec3 }
  | { readonly type: 'release'; readonly id: HandleId }
  | { readonly type: 'submit' }
  | { readonly type: 'reset' }
  | { readonly type: 'undo' }
  | { readonly type: 'continue' };

export interface LoggedCommand {
  readonly seq: number;
  readonly t: number;
  readonly phase: Phase;
  readonly type: Command['type'];
  readonly accepted: boolean;
}

export interface SessionView {
  readonly phase: Phase;
  readonly mode: PlayMode | null;
  readonly levelId: string | null;
  readonly levelTitle: string | null;
  readonly garmentName: string | null;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
  readonly result: ScoreBreakdown | null;
  readonly newBest: boolean;
  readonly best: BestRecord | null;
  readonly handles: readonly HandleId[];
  readonly canUndo: boolean;
  readonly tutorialStep: number | null;
  readonly notice: string | null;
  readonly error: string | null;
  /** The GPU device is gone: only a page reload can recover, so retrying is refused. */
  readonly deviceLost: boolean;
  readonly settleElapsedMs: number;
  /** Folding is on hold (pause menu open): cloth commands are refused and the clock stops. */
  readonly paused: boolean;
  readonly save: SaveData;
}

export interface SessionDeps {
  readonly runtime: ClothRuntime;
  readonly content: ContentRepository;
  readonly store: SaveStore;
  readonly clock: Clock;
  readonly audio?: AudioPort;
  readonly evaluate?: typeof defaultEvaluate;
}

/**
 * Settle detection: p95/mean speed below threshold for `quietMs`, else give up after `timeoutMs`.
 * Both are *simulated* milliseconds, so a busy GPU (slow-motion cloth) is not mistaken for cloth
 * that will not settle. `hardTimeoutMs` (wall clock) bounds the wait if the solver stalls.
 */
export const SETTLE = {
  pollMs: 120,
  quietMs: 500,
  timeoutMs: 8000,
  hardTimeoutMs: 40000,
  p95: 0.012,
  mean: 0.004,
} as const;
const GLITCH_NOTICE = 'The cloth simulation glitched, so the garment was reset.';
const MAX_UNDO = 15;
const LOG_LIMIT = 2000;

export class GameSession {
  private view: SessionView;
  private readonly listeners = new Set<() => void>();
  private bundle: LevelBundle | null = null;
  private seq = 0;
  private attempt = 0;
  private pausedAt: number | null = null;
  /** Paused time since `startedAt`, excluded from the attempt's time. */
  private pausedMs = 0;
  /** The lesson ran out or was skipped: restarts of this level don't show it again. */
  private lessonClosed = false;
  private readonly undoStack: Float32Array[] = [];
  private readonly log: LoggedCommand[] = [];
  private readonly offFault: () => void;

  constructor(private readonly deps: SessionDeps) {
    this.view = {
      phase: 'idle',
      mode: null,
      levelId: null,
      levelTitle: null,
      garmentName: null,
      startedAt: null,
      finishedAt: null,
      result: null,
      newBest: false,
      best: null,
      handles: [],
      canUndo: false,
      tutorialStep: null,
      notice: null,
      error: null,
      deviceLost: false,
      settleElapsedMs: 0,
      paused: false,
      save: deps.store.load(),
    };
    this.offFault = deps.runtime.onFault((f) => this.handleFault(f));
  }

  // --- observation -------------------------------------------------------------
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getView = (): SessionView => this.view;

  /** Bounded command log for debugging and future replay. */
  actionLog(): readonly LoggedCommand[] {
    return this.log;
  }

  /** Folding time of the current attempt, excluding time spent paused. */
  elapsedMs(): number {
    const v = this.view;
    if (v.startedAt === null) return 0;
    const end = v.finishedAt ?? this.deps.clock.now();
    // Never negative: a negative time would fail save validation (bests need timeMs >= 0).
    return Math.max(0, end - v.startedAt - this.pausedMs - this.pausedSince(v.startedAt, end));
  }

  private pausedSince(startedAt: number | null, now: number): number {
    if (this.pausedAt === null || startedAt === null) return 0;
    return Math.max(0, now - Math.max(this.pausedAt, startedAt));
  }

  /** Put folding on hold and let go of the cloth. Only while folding; false otherwise. */
  pause(): boolean {
    const { phase, paused } = this.view;
    if (paused || (phase !== 'ready' && phase !== 'playing')) return false;
    this.pausedAt = this.deps.clock.now();
    this.deps.runtime.releaseAll();
    this.set({ paused: true, handles: [] });
    return true;
  }

  resume(): boolean {
    if (!this.view.paused) return false;
    this.pausedMs += this.pausedSince(this.view.startedAt, this.deps.clock.now());
    this.pausedAt = null;
    this.set({ paused: false });
    return true;
  }

  private clearPause() {
    this.pausedAt = null;
    this.pausedMs = 0;
  }

  levels(): readonly LevelDef[] {
    return this.deps.content.levels();
  }

  isUnlocked(levelId: string): boolean {
    const level = this.levels().find((l) => l.id === levelId);
    return !!level && isUnlocked(level, this.view.save.bests);
  }

  currentBundle(): LevelBundle | null {
    return this.bundle;
  }

  private set(patch: Partial<SessionView>) {
    this.view = { ...this.view, ...patch };
    for (const l of this.listeners) l();
  }

  // --- lifecycle ---------------------------------------------------------------
  async start(levelId: string, mode: PlayMode): Promise<boolean> {
    if (this.view.phase === 'loading' || this.view.phase === 'settling') return false;
    if (this.view.deviceLost) return false;
    if (mode === 'challenge' && !this.isUnlocked(levelId)) return false;
    const attempt = ++this.attempt;
    this.clearPause();
    this.lessonClosed = false;
    this.set({
      phase: 'loading',
      mode,
      levelId,
      // Name the level while it loads, not the one before it.
      levelTitle: this.levels().find((l) => l.id === levelId)?.title ?? null,
      garmentName: null,
      result: null,
      newBest: false,
      error: null,
      notice: null,
      handles: [],
      startedAt: null,
      finishedAt: null,
      paused: false,
    });
    try {
      const bundle = this.deps.content.bundle(levelId);
      const seed = mode === 'challenge' ? 1 : Math.floor(this.deps.clock.now()) >>> 0;
      await this.deps.runtime.load(bundle, spawnFor(bundle.level, seed));
      if (attempt !== this.attempt) return false;
      this.bundle = bundle;
      this.undoStack.length = 0;
      this.set({
        phase: 'ready',
        levelTitle: bundle.level.title,
        garmentName: bundle.manifest.name,
        best: this.view.save.bests[levelId] ?? null,
        canUndo: false,
        tutorialStep: bundle.level.tutorial ? 0 : null,
      });
      return true;
    } catch (e) {
      if (attempt === this.attempt) this.set({ phase: 'error', error: messageOf(e) });
      return false;
    }
  }

  exitToMenu(): void {
    this.attempt++;
    this.deps.runtime.releaseAll();
    this.clearPause();
    this.set({
      phase: 'idle',
      handles: [],
      result: null,
      tutorialStep: null,
      notice: null,
      error: null,
      paused: false,
    });
  }

  async retry(): Promise<boolean> {
    const { levelId, mode } = this.view;
    if (!levelId || !mode) return false;
    if (this.view.phase === 'error') return this.start(levelId, mode);
    if (!this.dispatch({ type: 'reset' })) return false;
    return true;
  }

  /** Next level in list order (unlocked), or null. */
  nextLevelId(): string | null {
    const levels = this.levels();
    const i = levels.findIndex((l) => l.id === this.view.levelId);
    for (let k = i + 1; k < levels.length; k++)
      if (isUnlocked(levels[k]!, this.view.save.bests)) return levels[k]!.id;
    return null;
  }

  tutorialNext(): void {
    const steps = this.bundle?.level.tutorial;
    const i = this.view.tutorialStep;
    if (!steps || i === null) return;
    const next = i + 1 < steps.length ? i + 1 : null;
    if (next === null) this.lessonClosed = true;
    this.set({ tutorialStep: next });
  }

  /** Show a non-blocking message to the player (e.g. performance warnings). */
  notify(message: string): void {
    if (this.view.notice !== message) this.set({ notice: message });
  }

  dismissNotice(): void {
    if (this.view.notice) this.set({ notice: null });
  }

  updateSettings(patch: Partial<Settings>): void {
    const save = { ...this.view.save, settings: { ...this.view.save.settings, ...patch } };
    this.deps.store.save(save);
    this.set({ save });
  }

  resetProgress(): void {
    const save: SaveData = { ...this.view.save, bests: {}, tutorialDone: false };
    this.deps.store.save(save);
    this.set({ save, best: null });
  }

  dispose(): void {
    this.attempt++;
    this.offFault();
    this.listeners.clear();
  }

  // --- commands ----------------------------------------------------------------
  dispatch(cmd: Command): boolean {
    const accepted = this.apply(cmd);
    if (cmd.type !== 'move') {
      this.log.push({
        seq: ++this.seq,
        t: this.deps.clock.now(),
        phase: this.view.phase,
        type: cmd.type,
        accepted,
      });
      if (this.log.length > LOG_LIMIT) this.log.splice(0, this.log.length - LOG_LIMIT);
    } else this.seq++;
    return accepted;
  }

  private apply(cmd: Command): boolean {
    const { phase } = this.view;
    const rt = this.deps.runtime;
    const folding = phase === 'ready' || phase === 'playing';
    // Paused: the cloth is on hold, but releasing and starting over are still allowed.
    const interactive = folding && !this.view.paused;
    switch (cmd.type) {
      case 'grab': {
        if (!interactive) return false;
        if (this.view.handles.includes(cmd.id)) return false;
        if (cmd.id === 'hand' && this.view.mode === 'practice') {
          const cp = rt.checkpoint();
          if (cp) {
            this.undoStack.push(cp);
            if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
          }
        }
        rt.grab(cmd.id, cmd.vertex, cmd.target);
        this.deps.audio?.play(cmd.id === 'hand' ? 'grab' : 'pin');
        const patch: { -readonly [K in keyof SessionView]?: SessionView[K] } = {
          handles: [...this.view.handles, cmd.id],
          canUndo: this.undoStack.length > 0,
          notice: null,
        };
        if (phase === 'ready') {
          patch.phase = 'playing';
          patch.startedAt = this.deps.clock.now();
        }
        this.set(patch);
        if (cmd.id === 'hand') this.advanceTutorial('grab');
        return true;
      }
      case 'move': {
        if (!interactive || !this.view.handles.includes(cmd.id)) return false;
        rt.moveHandle(cmd.id, cmd.target);
        return true;
      }
      case 'release': {
        if (!this.view.handles.includes(cmd.id)) return false;
        rt.releaseHandle(cmd.id);
        this.deps.audio?.play('release');
        this.set({ handles: this.view.handles.filter((h) => h !== cmd.id) });
        if (cmd.id === 'hand') this.advanceTutorial('release');
        return true;
      }
      case 'reset': {
        if (!(folding || phase === 'settling' || phase === 'scored')) return false;
        this.restartAttempt();
        return true;
      }
      case 'undo': {
        if (phase !== 'playing' || !interactive || this.view.mode !== 'practice') return false;
        const cp = this.undoStack.pop();
        if (!cp) return false;
        rt.restore(cp);
        this.set({ handles: [], canUndo: this.undoStack.length > 0 });
        return true;
      }
      case 'submit': {
        if (phase !== 'playing' || !interactive) return false;
        rt.releaseAll();
        this.deps.audio?.play('submit');
        this.set({
          phase: 'settling',
          handles: [],
          settleElapsedMs: 0,
          finishedAt: this.deps.clock.now(),
        });
        this.advanceTutorial('submit');
        void this.settleAndScore(++this.attempt);
        return true;
      }
      case 'continue': {
        // Keep folding after a result: always in practice, or when the attempt was not scorable.
        if (phase !== 'scored') return false;
        if (this.view.mode !== 'practice' && this.view.result?.valid) return false;
        // Settling and reading the result is not folding time: count it like a pause.
        const { startedAt, finishedAt } = this.view;
        if (startedAt !== null && finishedAt !== null)
          this.pausedMs += Math.max(0, this.deps.clock.now() - finishedAt);
        this.set({ phase: 'playing', result: null, finishedAt: null });
        return true;
      }
    }
  }

  /**
   * Respawn the garment and start a fresh attempt: nothing held, no undo history, and no time
   * (including paused time) carried over. Shared by Start over and the NaN auto-reset, so the two
   * can't drift apart.
   */
  private restartAttempt(extra: Partial<SessionView> = {}) {
    this.attempt++;
    this.deps.runtime.reset();
    this.undoStack.length = 0;
    this.clearPause();
    this.set({
      phase: 'ready',
      paused: false,
      handles: [],
      startedAt: null,
      finishedAt: null,
      result: null,
      newBest: false,
      canUndo: false,
      settleElapsedMs: 0,
      tutorialStep: this.bundle?.level.tutorial && !this.lessonClosed ? 0 : null,
      ...extra,
    });
  }

  private advanceTutorial(event: 'grab' | 'release' | 'submit') {
    const steps = this.bundle?.level.tutorial;
    const i = this.view.tutorialStep;
    if (!steps || i === null) return;
    if (steps[i]?.waitFor === event) this.tutorialNext();
  }

  private async settleAndScore(attempt: number): Promise<void> {
    const { clock, runtime } = this.deps;
    const gen = runtime.generation;
    const wall0 = clock.now();
    const sim0 = runtime.simTime;
    let quietSince: number | null = null;
    try {
      for (;;) {
        await clock.delay(SETTLE.pollMs);
        if (attempt !== this.attempt) return;
        const m = await runtime.readMotion();
        if (attempt !== this.attempt || m.generation !== gen) return;
        const simMs = (runtime.simTime - sim0) * 1000;
        const quiet = m.p95 < SETTLE.p95 && m.mean < SETTLE.mean;
        quietSince = quiet ? (quietSince ?? simMs) : null;
        this.set({ settleElapsedMs: simMs });
        if (quietSince !== null && simMs - quietSince >= SETTLE.quietMs) break;
        if (simMs >= SETTLE.timeoutMs) break;
        if (clock.now() - wall0 >= SETTLE.hardTimeoutMs) break;
      }
    } catch (e) {
      if (attempt === this.attempt) this.set({ phase: 'error', error: messageOf(e) });
      return;
    }
    await this.scoreNow(attempt, gen);
  }

  /**
   * Score the cloth as it is now and show the result, unless a newer attempt took over.
   * `glitched`: the solver reported NaN while settling, so respawn the cloth after scoring.
   */
  private async scoreNow(attempt: number, gen: number, glitched = false): Promise<void> {
    try {
      const snapshot = await this.deps.runtime.readSnapshot();
      if (attempt !== this.attempt || snapshot.generation !== gen) return;
      const bundle = this.bundle!;
      const result = (this.deps.evaluate ?? defaultEvaluate)(bundle.evaluation, snapshot);
      this.finishAttempt(result, glitched || result.reasons.includes('nan'));
    } catch (e) {
      if (attempt === this.attempt) this.set({ phase: 'error', error: messageOf(e) });
    }
  }

  private finishAttempt(result: ScoreBreakdown, respawn: boolean) {
    const { mode, levelId } = this.view;
    let save = this.view.save;
    let newBest = false;
    if (result.valid && levelId && this.bundle) {
      // Erasing progress mid-attempt (Pause → Settings) can re-lock the level being played: a
      // best recorded now would be a medal on a level the player can't open.
      if (mode === 'challenge' && this.isUnlocked(levelId)) {
        const rec: BestRecord = {
          quality: result.quality,
          points: result.points,
          medal: result.medal,
          timeMs: this.elapsedMs(),
          profileId: result.profileId ?? '',
          rulesetVersion: result.rulesetVersion,
          garmentVersion: this.bundle.manifest.version,
          at: new Date(this.deps.clock.now()).toISOString(),
        };
        const r = recordBest(save.bests, levelId, rec);
        newBest = r.improved;
        save = { ...save, bests: r.bests };
      }
      if (this.bundle.level.tutorial && result.medal !== 'none')
        save = { ...save, tutorialDone: true };
      if (save !== this.view.save) this.deps.store.save(save);
    }
    // A glitched cloth must not be left behind the result: "Keep folding" would pick it up.
    if (respawn) {
      this.deps.runtime.reset();
      this.undoStack.length = 0;
    }
    this.deps.audio?.play(
      !result.valid || result.medal === 'none' ? 'fail' : newBest ? 'medal' : 'success',
    );
    this.set({
      phase: 'scored',
      result,
      save,
      newBest,
      best: levelId ? (save.bests[levelId] ?? null) : null,
      tutorialStep: null,
      canUndo: this.undoStack.length > 0,
    });
  }

  /**
   * A NaN is recoverable in every phase: the cloth simulates behind the results and the menus
   * too, so a late glitch must not replace them with the error screen. Device loss and other
   * faults are not.
   */
  private handleFault(f: RuntimeFault) {
    if (f.kind === 'nan') {
      switch (this.view.phase) {
        case 'ready':
        case 'playing':
          this.restartAttempt({ notice: GLITCH_NOTICE });
          return;
        case 'settling': {
          // Score it now: the result says the cloth glitched, then the cloth respawns.
          const attempt = ++this.attempt;
          void this.scoreNow(attempt, this.deps.runtime.generation, true);
          return;
        }
        case 'scored':
          this.deps.runtime.reset();
          this.undoStack.length = 0;
          this.set({ canUndo: false, notice: GLITCH_NOTICE });
          return;
        case 'idle':
          this.deps.runtime.reset();
          this.undoStack.length = 0;
          return;
        case 'loading':
        case 'error':
          return; // The garment is being replaced, or the player is already being told.
      }
    }
    this.attempt++;
    this.set({
      phase: 'error',
      handles: [],
      error: f.message,
      deviceLost: this.view.deviceLost || f.kind === 'device-lost',
    });
  }
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
