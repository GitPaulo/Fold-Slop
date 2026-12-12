import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import { useGame, useSessionView } from '../GameContext';

export function TutorialCard() {
  const { session } = useGame();
  const view = useSessionView();
  const steps = session.currentBundle()?.level.tutorial;
  const i = view.tutorialStep;
  if (!steps || i === null || !steps[i]) return null;
  const step = steps[i];
  const manual = step.waitFor === 'fold' || step.waitFor === 'none';
  const skip = () => {
    for (let k = i; k < steps.length; k++) session.tutorialNext();
  };
  return (
    <Paper
      className="glass"
      p="md"
      maw={380}
      style={{ position: 'absolute', left: 16, bottom: 18 }}
      role="region"
      aria-label="Tutorial"
      aria-live="polite"
      data-testid="tutorial"
    >
      <Stack gap={6}>
        <Text size="xs" c="dimmed" fw={700}>
          TUTORIAL {i + 1}/{steps.length}
        </Text>
        <Text fw={800}>{step.title}</Text>
        <Text size="sm">{step.body}</Text>
        <Group justify="flex-end" gap="xs">
          <Button size="xs" variant="subtle" onClick={skip}>
            Skip
          </Button>
          {manual && (
            <Button size="xs" onClick={() => session.tutorialNext()}>
              Got it
            </Button>
          )}
        </Group>
      </Stack>
    </Paper>
  );
}
