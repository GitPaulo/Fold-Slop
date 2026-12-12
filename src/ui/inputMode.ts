/**
 * Which device the player is using right now. Key hints are shown only to keyboard players and
 * hide again as soon as the mouse moves, so mouse players never see a wall of key chips.
 */
import { useSyncExternalStore } from 'react';

type Mode = 'pointer' | 'keyboard';

let mode: Mode = 'pointer';
const listeners = new Set<() => void>();

function set(next: Mode) {
  if (next === mode) return;
  mode = next;
  for (const l of listeners) l();
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
  set('keyboard');
}

function onPointer(e: PointerEvent) {
  // Synthetic pointer events with no movement (e.g. after a scroll) must not flip the mode.
  if (e.type === 'pointermove' && e.movementX === 0 && e.movementY === 0) return;
  set('pointer');
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('pointermove', onPointer, true);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('pointermove', onPointer, true);
    }
  };
}

export function useKeyboardMode(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => mode === 'keyboard',
    () => false,
  );
}
