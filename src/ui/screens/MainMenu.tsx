/**
 * Title screen. One clear main action, centred and focused, chosen from progress:
 * first visit → Play (starts the lesson); returning → Continue the next level; all medals →
 * Levels to chase gold. Everything else is secondary or tucked into the corner.
 */
import { useSyncExternalStore } from 'react';
import { useGame, useSessionView } from '../GameContext';
import { useUi } from '../UiContext';
import { useHotkeys } from '../useHotkeys';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { MedalSummary } from '../components/Medals';
import { Tag } from '../components/Tag';
import { progressOf } from '../progress';
import type { PlayMode } from '../../domain/progression/levels';
import styles from './Screen.module.css';

export function MainMenu({ onLevels }: { onLevels: (mode: PlayMode) => void }) {
  const { session, audio } = useGame();
  const waiting = useSyncExternalStore(audio.subscribe, audio.waitingForGesture);
  const { openHelp, openSettings } = useUi();
  const { save } = useSessionView();
  const levels = session.levels();
  const p = progressOf(levels, save.bests, save.tutorialDone);
  const level = p.firstVisit ? levels[0] : p.continueLevel;
  const start = () => {
    if (level) void session.start(level.id, 'challenge');
    else onLevels('challenge');
  };
  const sublabel = p.firstVisit
    ? 'Starts with a quick lesson'
    : (level?.title ?? (p.belowGold > 0 ? `Go for gold on all ${p.total}` : 'Replay any level'));
  useHotkeys({
    Enter: start,
    NumpadEnter: start,
    KeyH: openHelp,
    F1: openHelp,
    KeyS: openSettings,
    KeyP: () => onLevels('practice'),
    KeyL: () => onLevels('challenge'),
  });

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
        <Button variant="chip" icon={<Icon name="settings" />} onClick={openSettings} keyHint="S">
          Settings
        </Button>
      </div>

      <div className={styles.actions}>
        <Button
          variant="primary"
          size="xl"
          autoFocus
          keyHint="Enter"
          sublabel={sublabel}
          onClick={start}
        >
          {p.firstVisit ? 'Play' : level ? 'Continue' : 'Levels'}
        </Button>
        {p.firstVisit ? (
          <Button variant="secondary" size="lg" keyHint="P" onClick={() => onLevels('practice')}>
            Practice
          </Button>
        ) : (
          p.continueLevel && (
            <Button variant="secondary" size="lg" keyHint="L" onClick={() => onLevels('challenge')}>
              Levels
            </Button>
          )
        )}
      </div>

      {waiting &&
        !save.settings.muted &&
        save.settings.volume > 0 &&
        save.settings.musicVolume > 0 && (
          <span className={styles.soundPrompt}>Click anywhere for sound</span>
        )}
      {!p.firstVisit && (
        <div className={styles.footLeft}>
          <MedalSummary progress={p} />
        </div>
      )}
    </nav>
  );
}
