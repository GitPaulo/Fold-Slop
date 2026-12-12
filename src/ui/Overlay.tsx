/** Phase router for everything drawn over the 3D table, plus app-wide modals and shortcuts. */
import { Notification } from '@mantine/core';
import { useCallback, useState } from 'react';
import { useGame, useSessionView } from './GameContext';
import { HelpModal } from './components/HelpModal';
import { SettingsModal } from './components/SettingsModal';
import { Hud } from './screens/Hud';
import { LevelSelect } from './screens/LevelSelect';
import { LoadingCard } from './screens/LoadingCard';
import { MainMenu } from './screens/MainMenu';
import { Results } from './screens/Results';
import { ErrorScreen } from './screens/ErrorScreen';
import { useShortcuts } from './useShortcuts';
import type { PlayMode } from '../domain/progression/levels';

export type MenuPage =
  { readonly page: 'main' } | { readonly page: 'levels'; readonly mode: PlayMode };

export function Overlay() {
  const game = useGame();
  const view = useSessionView();
  const [menu, setMenu] = useState<MenuPage>({ page: 'main' });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const modalOpen = settingsOpen || helpOpen;

  const openHelp = useCallback(() => setHelpOpen(true), []);
  useShortcuts({ disabled: modalOpen, openHelp });

  const toMenu = (page: MenuPage = { page: 'main' }) => {
    game.session.exitToMenu();
    setMenu(page);
  };

  let body: React.ReactNode = null;
  switch (view.phase) {
    case 'idle':
      body =
        menu.page === 'main' ? (
          <MainMenu
            onPlay={(mode) => setMenu({ page: 'levels', mode })}
            onSettings={() => setSettingsOpen(true)}
            onHelp={openHelp}
          />
        ) : (
          <LevelSelect mode={menu.mode} onBack={() => setMenu({ page: 'main' })} />
        );
      break;
    case 'loading':
      body = <LoadingCard />;
      break;
    case 'ready':
    case 'playing':
    case 'settling':
      body = (
        <Hud
          onMenu={() => toMenu(view.mode ? { page: 'levels', mode: view.mode } : { page: 'main' })}
          onSettings={() => setSettingsOpen(true)}
          onHelp={openHelp}
        />
      );
      break;
    case 'scored':
      body = (
        <Results
          onMenu={() => toMenu(view.mode ? { page: 'levels', mode: view.mode } : { page: 'main' })}
        />
      );
      break;
    case 'error':
      body = (
        <ErrorScreen
          message={view.error ?? 'Unknown error'}
          onRetry={() => void game.session.retry()}
          onMenu={() => toMenu()}
        />
      );
      break;
  }

  return (
    <div className="overlay">
      {body}
      {view.notice && (
        <Notification
          role="status"
          color="yellow"
          title="Heads up"
          onClose={() => game.session.dismissNotice()}
          style={{
            position: 'absolute',
            top: 80,
            left: '50%',
            transform: 'translateX(-50%)',
            maxWidth: 420,
          }}
        >
          {view.notice}
        </Notification>
      )}
      <SettingsModal opened={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <HelpModal opened={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
