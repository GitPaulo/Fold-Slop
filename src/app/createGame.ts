/**
 * Composition root: builds the adapters, injects them into the GameSession and wires the
 * engine-side views to session state. The only module that knows every layer.
 */
import { GameSession, type SessionView } from '../application/GameSession';
import { ContentCatalog } from '../content/catalog';
import type { LevelBundle } from '../domain/bundle';
import { GuideView } from '../engine/GuideView';
import { InputController } from '../engine/InputController';
import { NedoClothRuntime } from '../engine/NedoClothRuntime';
import { Stage } from '../engine/Stage';
import { WebAudioPort } from '../platform/audio';
import { browserClock, onReducedMotionChange, prefersReducedMotion } from '../platform/browser';
import { LocalSaveStore } from '../platform/saveStore';
import { createAssistPanel } from './assistPanel';

export interface Game {
  readonly stage: Stage;
  readonly runtime: NedoClothRuntime;
  readonly session: GameSession;
  readonly input: InputController;
  readonly content: ContentCatalog;
  readonly audio: WebAudioPort;
  reducedMotion(): boolean;
  toggleCamera(): void;
  dispose(): void;
}

export async function createGame(container: HTMLElement): Promise<Game> {
  const content = ContentCatalog.load();
  const stage = await Stage.create(container);
  const runtime = new NedoClothRuntime(stage);
  const audio = new WebAudioPort();
  const session = new GameSession({
    runtime,
    content,
    store: new LocalSaveStore(),
    clock: browserClock,
    audio,
  });
  const input = new InputController({
    stage,
    runtime,
    dispatch: (cmd) => session.dispatch(cmd),
    handles: () => session.getView().handles,
    invertWheel: () => session.getView().save.settings.invertWheel,
    showLiftGuide: () => session.getView().save.settings.showLiftGuide,
    bundle: () => session.currentBundle(),
  });
  // Folding assists are a play-test option for now: `?assists` shows the tuning panel.
  const assists = new URLSearchParams(location.search).has('assists')
    ? createAssistPanel((s) => {
        input.setAssists(s);
        runtime.handSpan = s.span;
        runtime.pinchEnabled = s.pinch;
      })
    : null;
  const guide = new GuideView(stage);

  const reducedMotion = () => {
    const m = session.getView().save.settings.reducedMotion;
    return m === 'on' || (m === 'system' && prefersReducedMotion());
  };

  let prev: SessionView | null = null;
  const apply = () => {
    const v = session.getView();
    // Phase, guide and handle changes can affect the scene even with resting cloth.
    stage.requestRender();
    const s = v.save.settings;
    input.enabled = (v.phase === 'ready' || v.phase === 'playing') && !v.paused;
    if (!input.enabled) input.panicRelease();
    // Paused: freeze the cloth and stop drawing (no GPU work behind the pause menu).
    if (v.paused) stage.stop();
    else stage.start();
    if (v.phase !== prev?.phase) frameShot(v.phase);
    input.syncHandles();
    if (s !== prev?.save.settings || v.phase !== prev?.phase)
      audio.configure(s, v.phase === 'idle');
    stage.reducedMotion = reducedMotion();
    runtime.setQuality(s.quality);
    const guideKey = (x: SessionView | null) =>
      x
        ? `${x.levelId}|${x.mode}|${x.save.settings.showGuide}|${x.phase === 'loading' || x.phase === 'idle'}`
        : '';
    if (guideKey(v) !== guideKey(prev))
      guide.show(
        session.currentBundle(),
        v.mode === 'practice' && s.showGuide && v.phase !== 'loading' && v.phase !== 'idle',
      );
    if (v.phase === 'idle' && stage.orbiting) stage.setOrbit(false);
    prev = v;
  };

  // Results: ease in on the finished fold (and back to the table for anything else).
  let shotRequest = 0;
  const frameShot = (phase: SessionView['phase']) => {
    const req = ++shotRequest;
    if (phase !== 'scored') {
      const bundle = phase === 'idle' ? null : session.currentBundle();
      stage.setShot({ kind: 'home', halfWidth: bundle ? portraitHalfWidth(bundle) : undefined });
      return;
    }
    if (stage.orbiting) stage.setOrbit(false);
    void runtime.readSnapshot().then(
      (snap) => {
        if (req !== shotRequest) return;
        const [x, z] = centreOf(snap.positions);
        stage.setShot({ kind: 'results', x, z });
      },
      () => undefined, // A lost snapshot only costs the camera move.
    );
  };
  const unsub = session.subscribe(apply);
  // "Follow system" must follow a change made while the game is open, too.
  const offMotion = onReducedMotionChange(apply);
  apply();
  const stopLagWatch = watchSimulationSpeed(runtime, session);

  const game: Game = {
    stage,
    runtime,
    session,
    input,
    content,
    audio,
    reducedMotion,
    toggleCamera() {
      // Looking around while holding cloth would drag it with the view: not while holding.
      if (session.getView().handles.length > 0) return;
      input.panicRelease();
      stage.setOrbit(!stage.orbiting);
    },
    dispose() {
      stopLagWatch();
      unsub();
      offMotion();
      session.dispose();
      input.dispose();
      assists?.dispose();
      guide.dispose();
      runtime.dispose();
      stage.dispose();
      audio.dispose();
    },
  };

  return game;
}

/** Centre of the cloth's footprint on the table (x, z). */
/**
 * How much table a portrait screen should show for this level: the garment as it spawns
 * (turned by up to its spawn yaw, and shifted by its offset) plus room to lift and carry.
 */
function portraitHalfWidth(bundle: LevelBundle): number {
  const { bounds } = bundle.geometry;
  const { yawDeg, offset } = bundle.level.spawn;
  const yaw = (yawDeg * Math.PI) / 180;
  const w = bounds.maxX - bounds.minX;
  const d = bounds.maxZ - bounds.minZ;
  const span = w * Math.cos(yaw) + d * Math.sin(yaw);
  return Math.min(0.47, Math.max(0.25, span / 2 + offset + 0.06));
}

function centreOf(positions: Float32Array): [number, number] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!;
    const z = positions[i + 2]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return Number.isFinite(minX) ? [(minX + maxX) / 2, (minZ + maxZ) / 2] : [0, 0];
}

export const SLOW_GPU_NOTICE =
  'Your graphics card is busy, so the cloth is moving in slow motion. Closing other games or ' +
  '3D apps helps. Scoring waits for the cloth, so your result is not affected.';

/**
 * Warn once per level when the solver keeps running well below real time (busy or weak GPU).
 * Sampled once a second while folding; 3 slow samples in a row trigger the notice.
 */
function watchSimulationSpeed(runtime: NedoClothRuntime, session: GameSession): () => void {
  let lastSim = runtime.simTime;
  let lastWall = performance.now();
  let slow = 0;
  let warnedFor: string | null = null;
  const id = setInterval(() => {
    const v = session.getView();
    const sim = runtime.simTime;
    const wall = performance.now();
    const ratio = (sim - lastSim) / Math.max(1e-3, (wall - lastWall) / 1000);
    lastSim = sim;
    lastWall = wall;
    const active = (v.phase === 'ready' || v.phase === 'playing') && !v.paused && !document.hidden;
    slow = active && ratio < 0.6 ? slow + 1 : 0;
    if (slow >= 3 && warnedFor !== v.levelId) {
      warnedFor = v.levelId;
      session.notify(SLOW_GPU_NOTICE);
    }
  }, 1000);
  return () => clearInterval(id);
}
