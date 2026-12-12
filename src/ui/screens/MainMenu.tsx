import { Button, Paper, Stack, Text, Title } from '@mantine/core';
import type { PlayMode } from '../../domain/progression/levels';
import { useGame, useSessionView } from '../GameContext';

export function MainMenu({
  onPlay,
  onSettings,
  onHelp,
}: {
  onPlay: (mode: PlayMode) => void;
  onSettings: () => void;
  onHelp: () => void;
}) {
  const { session } = useGame();
  const view = useSessionView();
  const firstTime = !view.save.tutorialDone;
  return (
    <Paper className="glass menu-panel" p="xl" component="nav" aria-label="Main menu">
      <Stack gap="md">
        <div>
          <Title order={1}>Fold Slop</Title>
          <Text c="dimmed">A calm little laundry table. Grab, lift and fold.</Text>
        </div>
        {firstTime ? (
          <Button
            size="lg"
            onClick={() => void session.start('first-fold', 'challenge')}
            data-autofocus
          >
            Start the tutorial
          </Button>
        ) : (
          <Button size="lg" onClick={() => onPlay('challenge')} data-autofocus>
            Play
          </Button>
        )}
        {firstTime && (
          <Button variant="light" onClick={() => onPlay('challenge')}>
            Choose a level
          </Button>
        )}
        <Button variant="light" onClick={() => onPlay('practice')}>
          Practice (free folding, undo, guide)
        </Button>
        <Button variant="subtle" onClick={onHelp}>
          How to play
        </Button>
        <Button variant="subtle" onClick={onSettings}>
          Settings
        </Button>
      </Stack>
    </Paper>
  );
}
