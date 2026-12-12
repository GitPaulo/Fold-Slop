import { Center, Loader, Stack, Text, Title } from '@mantine/core';

export function BootScreen({ message }: { message: string }) {
  return (
    <Center className="overlay" style={{ pointerEvents: 'auto' }}>
      <Stack align="center" gap="xs" role="status" aria-live="polite">
        <Title order={1}>Fold Slop</Title>
        <Loader color="fern" type="dots" />
        <Text c="dimmed">{message}</Text>
      </Stack>
    </Center>
  );
}
