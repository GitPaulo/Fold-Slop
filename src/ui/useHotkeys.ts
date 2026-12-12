/**
 * Screen-scoped keyboard shortcuts. Each screen declares only the keys that make sense on it,
 * so there is no global switch over game phases. Keys are matched on `KeyboardEvent.code`.
 *
 * Shortcuts stand down while a dialog is open, while typing in a field, and (for Enter and
 * Space) while a button or link has focus, so native activation always wins.
 */
import { useEffect, useRef } from 'react';
import { useUi } from './UiContext';

export type Hotkeys = Readonly<Record<string, (e: KeyboardEvent) => void>>;

const NATIVE_ACTIVATION = new Set(['Enter', 'NumpadEnter', 'Space']);

export function useHotkeys(keys: Hotkeys, enabled = true): void {
  const { modalOpen } = useUi();
  const ref = useRef(keys);
  useEffect(() => {
    ref.current = keys;
  });

  useEffect(() => {
    if (!enabled || modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.metaKey) return;
      // A held key must not fire again on the next screen (e.g. Enter held through Done
      // folding skipping the result). Only arrows repeat, for moving through lists.
      if (e.repeat && !e.code.startsWith('Arrow')) {
        if (ref.current[e.code]) e.preventDefault();
        return;
      }
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (NATIVE_ACTIVATION.has(e.code) && t?.closest('button, a')) return;
      const code = e.ctrlKey ? `Ctrl+${e.code}` : e.code;
      const handler = ref.current[code];
      if (!handler) return;
      e.preventDefault();
      handler(e);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, modalOpen]);
}
