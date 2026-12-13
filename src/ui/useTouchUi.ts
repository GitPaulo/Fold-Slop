/**
 * Whether to show the touch version of the controls: on-screen lift and pin buttons, touch
 * wording in the legend and lessons, and no keyboard hints.
 *
 * Starts from the device (no fine pointer means a phone or tablet) and then follows the last
 * thing the player actually used, so a touch laptop switches when the screen is tapped and back
 * when the mouse is clicked.
 */
import { useSyncExternalStore } from 'react';

const FINE_POINTER = '(any-pointer: fine)';

let touch =
  typeof matchMedia !== 'undefined' && typeof window !== 'undefined'
    ? !matchMedia(FINE_POINTER).matches
    : false;
const listeners = new Set<() => void>();
let installed = false;

function set(next: boolean) {
  if (next === touch) return;
  touch = next;
  for (const l of listeners) l();
}

function install() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  // Capture phase, so the switch happens before the control that was touched reacts.
  window.addEventListener(
    'pointerdown',
    (e) => set(e.pointerType === 'touch' || e.pointerType === 'pen'),
    { capture: true, passive: true },
  );
}

function subscribe(listener: () => void) {
  install();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = () => touch;

export function useTouchUi(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

/** Whether a physical keyboard has been used, so key hints are worth showing to a touch player. */
let keyboardSeen = false;
const keyListeners = new Set<() => void>();
let keysInstalled = false;

function subscribeKeys(listener: () => void) {
  if (!keysInstalled && typeof window !== 'undefined') {
    keysInstalled = true;
    window.addEventListener(
      'keydown',
      (e) => {
        // Ignore on-screen keyboards typing into fields; only shortcuts count.
        if (keyboardSeen || e.isComposing || e.key === 'Unidentified') return;
        keyboardSeen = true;
        for (const l of keyListeners) l();
      },
      { capture: true, passive: true },
    );
  }
  keyListeners.add(listener);
  return () => keyListeners.delete(listener);
}

export function useKeyboardSeen(): boolean {
  return useSyncExternalStore(
    subscribeKeys,
    () => keyboardSeen,
    () => false,
  );
}
