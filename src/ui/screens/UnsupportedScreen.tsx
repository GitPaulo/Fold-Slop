import { Anchor, Center, List, Paper, Stack, Text, Title } from '@mantine/core';
import type { Capability } from '../../platform/browser';

export function UnsupportedScreen({
  capability,
}: {
  capability: Extract<Capability, { ok: false }>;
}) {
  return (
    <Center h="100%" p="md">
      <Paper className="glass" p="xl" maw={560} data-testid="unsupported">
        <Stack gap="sm">
          <Title order={2}>This browser can't run the cloth simulation</Title>
          <Text>
            Fold Slop simulates fabric on your graphics card with <b>WebGPU</b>, and it isn't
            available here.
          </Text>
          <List size="sm" spacing={4}>
            <List.Item>Use a recent desktop Chrome or Edge (version 113 or newer).</List.Item>
            <List.Item>
              Make sure hardware acceleration is turned on in the browser settings.
            </List.Item>
            <List.Item>Update your graphics drivers, then restart the browser.</List.Item>
          </List>
          <Text size="xs" c="dimmed">
            Details: {capability.detail}
          </Text>
          <Text size="sm">
            <Anchor href="https://caniuse.com/webgpu" target="_blank" rel="noreferrer">
              Check WebGPU support
            </Anchor>
          </Text>
        </Stack>
      </Paper>
    </Center>
  );
}
