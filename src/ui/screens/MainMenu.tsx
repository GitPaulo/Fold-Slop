/**
 * Title screen. One clear main action, centred and focused, chosen from progress:
 * first visit → Play (starts the lesson); returning → Continue the next level; all medals →
 * Levels to chase gold. Everything else is secondary or tucked into the corner.
 */
import { useGame, useSessionView } from '../GameContext';
import { useUi } from '../UiContext';
import { useHotkeys } from '../useHotkeys';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { MedalSeal } from '../components/MedalSeal';
import { Tag } from '../components/Tag';
import { progressOf } from '../progress';
import type { PlayMode } from '../../domain/progression/levels';
import styles from './Screen.module.css';

export function MainMenu({ onLevels }: { onLevels: (mode: PlayMode) => void }) {
  const { session } = useGame();
  const { openHelp, openSettings } = useUi();
  const { save } = useSessionView();
  const levels = session.levels();
  const p = progressOf(levels, save.bests, save.tutorialDone);
  const first = levels[0];
  useHotkeys({ KeyH: openHelp, F1: openHelp });

  let main;
  if (p.firstVisit && first) {
    main = (
      <Button
        variant="primary"
        size="xl"
        autoFocus
        sublabel="Starts with a quick lesson"
        onClick={() => void session.start(first.id, 'challenge')}
      >
        Play
      </Button>
    );
  } else if (p.continueLevel) {
    const level = p.continueLevel;
    main = (
      <Button
        variant="primary"
        size="xl"
        autoFocus
        sublabel={level.title}
        onClick={() => void session.start(level.id, 'challenge')}
      >
        Continue
      </Button>
    );
  } else {
    main = (
      <Button
        variant="primary"
        size="xl"
        autoFocus
        sublabel={p.belowGold > 0 ? `Go for gold on all ${p.total}` : 'Replay any level'}
        onClick={() => onLevels('challenge')}
      >
        Levels
      </Button>
    );
  }

  return (
    <nav aria-label="Main menu">
      <Tag hang className={styles.logo}>
        <span className="eyebrow">Laundry table</span>
        <h1 className={styles.logoTitle}>Fold Slop</h1>
        <p className={styles.logoLine}>Grab it, lift it, fold it.</p>
      </Tag>

      <div className={styles.corner}>
        <Button variant="chip" icon={<Icon name="help" />} onClick={openHelp} keyHint="H">
          How to play
        </Button>
        <Button variant="chip" icon={<Icon name="settings" />} onClick={openSettings}>
          Settings
        </Button>
      </div>

      <div className={styles.actions}>
        {main}
        {p.firstVisit ? (
          <Button variant="secondary" size="lg" onClick={() => onLevels('practice')}>
            Practice
          </Button>
        ) : (
          p.continueLevel && (
            <Button variant="secondary" size="lg" onClick={() => onLevels('challenge')}>
              Levels
            </Button>
          )
        )}
      </div>

      {!p.firstVisit && (
        <div className={styles.footLeft}>
          <span className={styles.stat}>
            <MedalSeal medal={p.medals > 0 ? 'gold' : 'none'} size={30} decorative />
            <span>
              <span className={styles.statValue}>{p.medals}</span> of{' '}
              <span className={styles.statValue}>{p.total}</span> medals
            </span>
          </span>
        </div>
      )}
    </nav>
  );
}
