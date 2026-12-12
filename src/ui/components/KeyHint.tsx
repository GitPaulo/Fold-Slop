/** A key label. Help text stays readable even when button hints are disabled. */
import styles from './KeyHint.module.css';

export function KeyHint({
  children,
  decorative = false,
}: {
  children: string;
  decorative?: boolean;
}) {
  return (
    <kbd className={styles.kbd} aria-hidden={decorative || undefined}>
      {children}
    </kbd>
  );
}
