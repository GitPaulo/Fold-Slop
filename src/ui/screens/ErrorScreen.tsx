import { Button, Center, Code, Group, Paper, Stack, Text, Title } from '@mantine/core';

export function ErrorScreen({
  message,
  onRetry,
  onMenu,
}: {
  message: string;
  onRetry?: () => void;
  onMenu?: () => void;
}) {
  return (
    <Center className="overlay" style={{ pointerEvents: 'auto' }} p="md">
      <Paper className="glass" p="xl" maw={520} role="alert" data-testid="error-screen">
        <Stack gap="sm">
          <Title order={2}>Something went wrong</Title>
          <Text>
            The table hit a problem it couldn't recover from. Your progress is saved — reloading
            usually fixes it.
          </Text>
          <Code block>{message}</Code>
          <Group>
            {onRetry && (
              <Button variant="light" onClick={onRetry}>
                Try again
              </Button>
            )}
            {onMenu && (
              <Button variant="light" onClick={onMenu}>
                Back to menu
              </Button>
            )}
            <Button onClick={() => location.reload()}>Reload</Button>
          </Group>
        </Stack>
      </Paper>
    </Center>
  );
}
