import { MantineProvider } from '@mantine/core';
import { useEffect, useState } from 'react';
import { checkWebGPU, type Capability } from '../platform/browser';
import { ErrorBoundary } from './ErrorBoundary';
import { GameShell } from './GameShell';
import { BootScreen } from './screens/BootScreen';
import { UnsupportedScreen } from './screens/UnsupportedScreen';
import { theme } from './theme';
import './styles.css';

export function App() {
  const [cap, setCap] = useState<Capability | null>(null);
  useEffect(() => {
    let live = true;
    void checkWebGPU().then((c) => live && setCap(c));
    return () => {
      live = false;
    };
  }, []);
  return (
    <MantineProvider theme={theme} forceColorScheme="light">
      <ErrorBoundary>
        {!cap ? (
          <BootScreen message="Checking your graphics…" />
        ) : cap.ok ? (
          <GameShell />
        ) : (
          <UnsupportedScreen capability={cap} />
        )}
      </ErrorBoundary>
    </MantineProvider>
  );
}
