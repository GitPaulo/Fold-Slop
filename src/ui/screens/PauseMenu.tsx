/**
 * Pause: the cloth is dropped and frozen, and the table stops drawing. Resume leads; leaving
 * for the levels is the quietest option.
 */
import { useGame, useSessionView } from '../GameContext';
import { useUi } from '../UiContext';
import { useHotkeys } from '../useHotkeys';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { Tag } from '../components/Tag';
import screen from './Screen.module.css';
import styles from './PauseMenu.module.css';

export function PauseMenu({ onLevels }: { onLevels: () => void }) {
  const { session } = useGame();
  const view = useSessionView();
  const { openHelp, openSettings } = useUi();
  const resume = () => session.resume();

  useHotkeys({ Escape: resume, KeyH: openHelp, F1: openHelp, KeyS: openSettings, KeyL: onLevels });

  return (
    <>
      <div className={screen.scrim} onClick={resume} />
      <Tag className={styles.panel} role="dialog" aria-modal="true" aria-labelledby="pause-title">
        <span className="eyebrow" id="pause-title">
          Paused
        </span>
        <h2 className={styles.title}>{view.levelTitle}</h2>
        <p className={styles.line}>Your fold is kept just as it is.</p>
        <div className={styles.actions}>
          <Button variant="primary" size="lg" fullWidth autoFocus onClick={resume} keyHint="Esc">
            Resume
          </Button>
          <Button
            fullWidth
            onClick={() => {
              session.dispatch({ type: 'reset' });
            }}
          >
            Start over
          </Button>
          <div className={styles.pair}>
            <Button variant="secondary" icon={<Icon name="help" />} onClick={openHelp} keyHint="H">
              How to play
            </Button>
            <Button
              variant="secondary"
              icon={<Icon name="settings" />}
              onClick={openSettings}
              keyHint="S"
            >
              Settings
            </Button>
          </div>
          <Button variant="quiet" icon={<Icon name="back" />} onClick={onLevels} keyHint="L">
            Back to levels
          </Button>
        </div>
      </Tag>
    </>
  );
}
