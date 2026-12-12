import { Tag } from '../components/Tag';
import styles from './Card.module.css';

export function Dots() {
  return (
    <span className={styles.dots} aria-hidden>
      <span />
      <span />
      <span />
    </span>
  );
}

export function BootScreen({ message }: { message: string }) {
  return (
    <div className={styles.center}>
      <Tag className={`${styles.card} ${styles.small}`} role="status" aria-live="polite">
        <span className="eyebrow">Laundry table</span>
        <h1 className={styles.logo}>Fold Slop</h1>
        <Dots />
        <p className={styles.text}>{message}</p>
      </Tag>
    </div>
  );
}
