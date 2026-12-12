import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Game } from '../app/createGame';
import type { SessionView } from '../application/GameSession';
import type { HandView } from '../engine/InputController';

export const GameContext = createContext<Game | null>(null);

export function useGame(): Game {
  const g = useContext(GameContext);
  if (!g) throw new Error('useGame outside GameContext');
  return g;
}

export function useSessionView(): SessionView {
  const { session } = useGame();
  return useSyncExternalStore(session.subscribe, session.getView);
}

export function useHandView(): HandView {
  const { input } = useGame();
  return useSyncExternalStore(input.subscribe, input.getView);
}
