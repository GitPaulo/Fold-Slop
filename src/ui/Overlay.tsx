/**
 * Phase router for everything drawn over the 3D table. Owns menu navigation and the two
 * app-wide dialogs (How to play, Settings) and offers them to screens through UiContext.
 * Keyboard shortcuts are declared by each screen, not here.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { PlayMode } from '../domain/progression/levels';
import { onReducedMotionChange, prefersReducedMotion } from '../platform/browser';
import { useGame, useSessionView } from './GameContext';
import { UiContext, type UiApi } from './UiContext';
import { useKeyboardSeen, useTouchUi } from './useTouchUi';
import { HelpModal } from './components/HelpModal';
import { Notice } from './components/Notice';
import { SettingsModal } from './components/SettingsModal';
import { progressOf } from './progress';
import { ErrorScreen } from './screens/ErrorScreen';
import { Hud } from './screens/Hud';
import { LevelSelect } from './screens/LevelSelect';
import { LoadingCard } from './screens/LoadingCard';
import { MainMenu } from './screens/MainMenu';
import { PauseMenu } from './screens/PauseMenu';
import { Results } from './screens/Results';

type MenuPage = { readonly page: 'main' } | { readonly page: 'levels'; readonly mode: PlayMode };

// Resolve the whole control, including icons, key hints and Mantine's portalled controls.
function controlAt(target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  const control = target.closest('button, input[type="checkbox"], input[type="radio"], label');
  const input = control instanceof HTMLLabelElement ? control.control : control;
  return input?.matches(':disabled, [aria-disabled="true"]') ? null : input;
}

export function Overlay() {
  const game = useGame();
  const { session } = game;
  const view = useSessionView();
  const [menu, setMenu] = useState<MenuPage>({ page: 'main' });
  const [selected, setSelected] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'help' | 'settings' | null>(null);
  const touch = useTouchUi();
  const keyboardSeen = useKeyboardSeen();
  // Key hints are noise on a phone: show them to touch players only once a keyboard turns up.
  const showShortcuts = view.save.settings.showShortcuts && (!touch || keyboardSeen);

  const ui = useMemo<UiApi>(
    () => ({
      showShortcuts,
      touch,
      modalOpen: dialog !== null,
      openHelp: () => setDialog('help'),
      openSettings: () => setDialog('settings'),
    }),
    [dialog, showShortcuts, touch],
  );

  // Reduced motion (Settings or system) also turns off UI animation: styles.css keys off this.
  // Subscribing to the system preference re-renders when it changes under "Follow system".
  useSyncExternalStore(onReducedMotionChange, prefersReducedMotion);
  const reduced = game.reducedMotion();
  useEffect(() => {
    document.documentElement.dataset.reducedMotion = String(reduced);
  }, [reduced]);

  const toLevels = () => {
    if (view.levelId) setSelected(view.levelId);
    session.exitToMenu();
    setMenu({ page: 'levels', mode: view.mode ?? 'challenge' });
  };

  // The level shown first in Levels: the one just played, else the one to continue.
  const levelsSelected =
    selected ??
    view.levelId ??
    progressOf(session.levels(), view.save.bests, view.save.tutorialDone).continueLevel?.id ??
    session.levels()[0]!.id;

  let body: React.ReactNode = null;
  switch (view.phase) {
    case 'idle':
      body =
        menu.page === 'main' ? (
          <MainMenu onLevels={(mode) => setMenu({ page: 'levels', mode })} />
        ) : (
          <LevelSelect
            mode={menu.mode}
            selectedId={levelsSelected}
            onSelect={setSelected}
            onMode={(mode) => setMenu({ page: 'levels', mode })}
            onBack={() => setMenu({ page: 'main' })}
          />
        );
      break;
    case 'loading':
      body = <LoadingCard />;
      break;
    case 'ready':
    case 'playing':
    case 'settling':
      body = (
        <>
          {/* While paused, the HUD is out of reach (no Tab, no clicks) behind the dialog. */}
          <div inert={view.paused}>
            <Hud />
          </div>
          {view.paused && <PauseMenu onLevels={toLevels} />}
        </>
      );
      break;
    case 'scored':
      body = <Results onLevels={toLevels} />;
      break;
    case 'error':
      body = (
        <ErrorScreen
          message={view.error ?? 'Unknown error'}
          // After device loss nothing on the page can draw again: only Reload is offered.
          onRetry={view.deviceLost ? undefined : () => void session.retry()}
          onMenu={
            view.deviceLost
              ? undefined
              : () => {
                  session.exitToMenu();
                  setMenu({ page: 'main' });
                }
          }
        />
      );
      break;
  }

  return (
    <UiContext.Provider value={ui}>
      <div
        className="overlay"
        onPointerOverCapture={(event) => {
          if (event.pointerType === 'touch' || event.buttons) return;
          const control = controlAt(event.target);
          if (control && control !== controlAt(event.relatedTarget)) game.audio.play('hover');
        }}
        onClickCapture={(event) => {
          // A label forwards its click to the input. Only play that second event.
          const control = controlAt(event.target);
          if (event.target instanceof Node && control?.contains(event.target))
            game.audio.play('click');
        }}
      >
        {body}
        {view.notice && <Notice message={view.notice} onClose={() => session.dismissNotice()} />}
        <SettingsModal opened={dialog === 'settings'} onClose={() => setDialog(null)} />
        <HelpModal opened={dialog === 'help'} onClose={() => setDialog(null)} />
      </div>
    </UiContext.Provider>
  );
}
