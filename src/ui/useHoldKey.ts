/**
 * Hold-to-confirm for destructive keys (R starts over). A tap does nothing, so a slip of the
 * finger next to Q/E/WASD can't wipe a fold. Returns progress 0..1 for the button to show.
 */
import { useEffect, useRef, useState } from 'react';
import { useUi } from './UiContext';

export function useHoldKey(
  code: string,
  holdMs: number,
  onComplete: () => void,
  enabled = true,
): number {
  const { modalOpen } = useUi();
  const [progress, setProgress] = useState(0);
  const done = useRef(onComplete);
  useEffect(() => {
    done.current = onComplete;
  });

  useEffect(() => {
    if (!enabled || modalOpen) return;
    let start: number | null = null;
    let raf = 0;
    const stop = () => {
      start = null;
      cancelAnimationFrame(raf);
      setProgress(0);
    };
    const tick = (now: number) => {
      if (start === null) return;
      const p = Math.min(1, (now - start) / holdMs);
      setProgress(p);
      if (p >= 1) {
        stop();
        done.current();
      } else raf = requestAnimationFrame(tick);
    };
    const onDown = (e: KeyboardEvent) => {
      if (e.code !== code || e.ctrlKey || e.altKey || e.metaKey) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('input, textarea, select')) return;
      e.preventDefault();
      if (e.repeat || start !== null) return;
      start = performance.now();
      raf = requestAnimationFrame(tick);
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === code) stop();
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', stop);
    return () => {
      stop();
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', stop);
    };
  }, [code, holdMs, enabled, modalOpen]);

  return progress;
}
