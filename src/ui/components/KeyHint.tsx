/** A key chip that only keyboard players see. Hidden from assistive tech (shortcuts are listed in How to play). */
import { useKeyboardMode } from '../inputMode';
import styles from './KeyHint.module.css';

export function KeyHint({ children, always = false }: { children: string; always?: boolean }) {
  const keyboard = useKeyboardMode();
  if (!keyboard && !always) return null;
  return (
    <kbd className={styles.kbd} aria-hidden>
      {children}
    </kbd>
  );
}
