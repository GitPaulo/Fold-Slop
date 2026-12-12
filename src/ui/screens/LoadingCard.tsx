import { useSessionView } from '../GameContext';
import { Tag } from '../components/Tag';
import { Dots } from './BootScreen';
import styles from './Card.module.css';

export function LoadingCard() {
  const view = useSessionView();
  return (
    <div className={styles.center}>
      <Tag className={`${styles.card} ${styles.small}`} role="status" aria-live="polite">
        <span className="eyebrow">{view.mode === 'practice' ? 'Practice' : 'Next up'}</span>
        <h2 className={styles.title}>{view.levelTitle ?? 'Laying it out'}</h2>
        <Dots />
      </Tag>
    </div>
  );
}
