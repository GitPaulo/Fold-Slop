/** App-wide UI state the overlay owns: which dialog is open, and how to open the others. */
import { createContext, useContext } from 'react';

export interface UiApi {
  readonly showShortcuts: boolean;
  /** Touch controls and wording: the player is using a touch screen (see useTouchUi). */
  readonly touch: boolean;
  /** True while Settings or How to play is open: screen shortcuts must stand down. */
  readonly modalOpen: boolean;
  openHelp(): void;
  openSettings(): void;
}

export const UiContext = createContext<UiApi | null>(null);

export function useUi(): UiApi {
  const ui = useContext(UiContext);
  if (!ui) throw new Error('useUi outside UiContext');
  return ui;
}
