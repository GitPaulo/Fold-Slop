import { Button } from '../components/Button';
import { Tag } from '../components/Tag';
import styles from './Card.module.css';

export function ErrorScreen({
  message,
  onRetry,
  onMenu,
}: {
  message: string;
  onRetry?: (() => void) | undefined;
  onMenu?: (() => void) | undefined;
}) {
  return (
    <div className={styles.center}>
      <Tag className={styles.card} role="alert" data-testid="error-screen">
        <span className="eyebrow">Something went wrong</span>
        <h2 className={styles.title}>The table got stuck</h2>
        <p className={styles.text}>Your medals are saved. Reloading usually fixes it.</p>
        <code className={styles.detail}>{message}</code>
        <div className={styles.actions}>
          <Button variant="primary" autoFocus onClick={() => location.reload()}>
            Reload
          </Button>
          {onRetry && <Button onClick={onRetry}>Try again</Button>}
          {onMenu && (
            <Button variant="quiet" onClick={onMenu}>
              Main menu
            </Button>
          )}
        </div>
      </Tag>
    </div>
  );
}
