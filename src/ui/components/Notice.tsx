/** A short message from the game (e.g. the slow-GPU warning), above the bottom bar. */
import { Icon } from './Icon';
import styles from './Notice.module.css';

export function Notice({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div className={styles.notice} role="status">
      <p className={styles.text}>{message}</p>
      <button type="button" className={styles.close} onClick={onClose}>
        <Icon name="check" size={16} />
        OK
      </button>
    </div>
  );
}
