import { Center, Loader, Paper, Stack, Text } from '@mantine/core';
import { useGame, useSessionView } from '../GameContext';

export function LoadingCard() {
  const { session } = useGame();
  const view = useSessionView();
  const title = session.levels().find((l) => l.id === view.levelId)?.title;
  return (
    <Center className="overlay">
      <Paper className="glass" p="lg" role="status" aria-live="polite">
        <Stack align="center" gap={6}>
          <Loader type="dots" />
          <Text>Laying out {title ? `“${title}”` : 'the garment'}…</Text>
        </Stack>
      </Paper>
    </Center>
  );
}
