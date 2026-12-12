/** Global keyboard shortcuts while folding. Hand movement keys live in the InputController. */
import { useEffect } from 'react';
import { useGame } from './GameContext';

export function useShortcuts({ disabled, openHelp }: { disabled: boolean; openHelp: () => void }) {
  const game = useGame();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (disabled || e.altKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [role="dialog"]')) return;
      const { session } = game;
      const phase = session.getView().phase;
      const folding = phase === 'ready' || phase === 'playing';
      const undo = (e.ctrlKey && e.code === 'KeyZ') || (!e.ctrlKey && e.code === 'KeyU');
      if (undo && folding) {
        e.preventDefault();
        session.dispatch({ type: 'undo' });
        return;
      }
      if (e.ctrlKey) return;
      switch (e.code) {
        case 'Enter':
        case 'NumpadEnter':
          // Let focused buttons handle their own Enter.
          if (t?.closest('button, a')) return;
          if (phase === 'playing') {
            e.preventDefault();
            session.dispatch({ type: 'submit' });
          }
          break;
        case 'KeyR':
          if (folding || phase === 'scored' || phase === 'settling') {
            e.preventDefault();
            session.dispatch({ type: 'reset' });
          }
          break;
        case 'KeyC':
          if (folding) {
            e.preventDefault();
            game.toggleCamera();
          }
          break;
        case 'KeyH':
        case 'F1':
          e.preventDefault();
          openHelp();
          break;
        case 'Escape':
          if (folding) game.input.panicRelease();
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [game, disabled, openHelp]);
}
