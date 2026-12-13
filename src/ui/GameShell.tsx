/**
 * Owns the game instance: creates it into a full-screen host element, provides it through
 * context and renders the overlay for the current phase. The canvas stays behind every screen.
 */
import { useEffect, useRef, useState } from 'react';
import type { Game } from '../app/createGame';
import { ErrorBoundary } from './ErrorBoundary';
import { GameContext } from './GameContext';
import { Overlay } from './Overlay';
import { BootScreen } from './screens/BootScreen';
import { ErrorScreen } from './screens/ErrorScreen';

export function GameShell() {
  const host = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let instance: Game | null = null;
    let uninstallDebug: (() => void) | null = null;
    // Deferred so StrictMode's mount → unmount → mount in development creates one GPU device,
    // not two (the first timer is cleared before it fires).
    const timer = setTimeout(() => {
      // The engine (three.js + solver + network weights) is a separate, lazily loaded chunk so the
      // capability check and boot screen appear immediately.
      import('../app/createGame')
        .then(({ createGame }) => createGame(el))
        .then(
          async (g) => {
            if (disposed) {
              g.dispose();
              return;
            }
            instance = g;
            setGame(g);
            if (new URLSearchParams(location.search).has('debug')) {
              const { installDebugApi } = await import('../app/debugApi');
              if (!disposed) uninstallDebug = installDebugApi(g).uninstall;
            }
          },
          (e: unknown) => {
            if (!disposed) setFailure(e instanceof Error ? e.message : String(e));
          },
        );
    }, 0);
    return () => {
      disposed = true;
      clearTimeout(timer);
      uninstallDebug?.();
      instance?.dispose();
      setGame(null);
    };
  }, []);

  return (
    <>
      <div ref={host} className="stage-host" />
      {failure ? (
        <ErrorScreen message={failure} />
      ) : game ? (
        <GameContext.Provider value={game}>
          {/* Inside the shell, so a screen that throws leaves the canvas and game running. */}
          <ErrorBoundary>
            <Overlay />
          </ErrorBoundary>
        </GameContext.Provider>
      ) : (
        <BootScreen message="Setting up the folding table…" />
      )}
    </>
  );
}
