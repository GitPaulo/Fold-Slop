/**
 * Composition root: builds the adapters, injects them into the GameSession and wires the
 * engine-side views to session state. The only module that knows every layer.
 */
import { GameSession, type SessionView } from '../application/GameSession';
import { ContentCatalog } from '../content/catalog';
import { GuideView } from '../engine/GuideView';
import { InputController } from '../engine/InputController';
import { NedoClothRuntime } from '../engine/NedoClothRuntime';
import { Stage } from '../engine/Stage';
import { WebAudioPort } from '../platform/audio';
import { browserClock, prefersReducedMotion } from '../platform/browser';
import { LocalSaveStore } from '../platform/saveStore';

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
  });
  const guide = new GuideView(stage);

  const reducedMotion = () => {
    const m = session.getView().save.settings.reducedMotion;
    return m === 'on' || (m === 'system' && prefersReducedMotion());
  };

  let prev: SessionView | null = null;
  const apply = () => {
    const v = session.getView();
    const s = v.save.settings;
    input.enabled = v.phase === 'ready' || v.phase === 'playing';
    if (!input.enabled) input.panicRelease();
    input.syncHandles();
    audio.setVolume(s.volume, s.muted);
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
  const unsub = session.subscribe(apply);
  apply();
  stage.start();

  const game: Game = {
    stage,
    runtime,
    session,
    input,
    content,
    audio,
    reducedMotion,
    toggleCamera() {
      input.panicRelease();
      stage.setOrbit(!stage.orbiting);
    },
    dispose() {
      unsub();
      session.dispose();
      input.dispose();
      guide.dispose();
      runtime.dispose();
      stage.dispose();
    },
  };

  return game;
}
