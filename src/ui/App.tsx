import { MantineProvider, Title, Text, Stack } from '@mantine/core';

export function App() {
  return (
    <MantineProvider>
      <Stack p="xl">
        <Title>Fold Slop</Title>
        <Text data-testid="build-info">Scaffold online.</Text>
      </Stack>
    </MantineProvider>
  );
}
