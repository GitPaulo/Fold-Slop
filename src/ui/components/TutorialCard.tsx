/**
 * The lesson coach: one short instruction at a time, beside the cloth. Steps that wait for an
 * action (grab, release, submit) advance by themselves; the others have a "Got it" button.
 */
import { useGame, useSessionView } from '../GameContext';
import { useUi } from '../UiContext';
import { Button } from './Button';
import styles from './TutorialCard.module.css';

export function TutorialCard() {
  const { session } = useGame();
  const view = useSessionView();
  const { touch } = useUi();
  const steps = session.currentBundle()?.level.tutorial;
  const i = view.tutorialStep;
  const step = steps && i !== null ? steps[i] : undefined;
  if (!steps || i === null || !step || view.paused) return null;
  const manual = step.waitFor === 'fold' || step.waitFor === 'none';
  const skip = () => {
    for (let k = i; k < steps.length; k++) session.tutorialNext();
  };
  return (
    <aside className={styles.card} aria-label="Lesson" data-testid="tutorial">
      <div className={styles.head}>
        <span className="eyebrow">
          Lesson <span className={styles.count}>{i + 1}</span> of{' '}
          <span className={styles.count}>{steps.length}</span>
        </span>
        <ol className={styles.dots} aria-hidden>
          {steps.map((_, k) => (
            <li key={k} data-state={k < i ? 'done' : k === i ? 'now' : undefined} />
          ))}
        </ol>
      </div>
      {/* Re-keyed per step so screen readers announce each new instruction. */}
      <div key={i} role="status" aria-live="polite" className={styles.body}>
        <h3 className={styles.title}>{step.title}</h3>
        <p className={styles.text}>{(touch && step.touchBody) || step.body}</p>
      </div>
      <div className={styles.foot}>
        <Button variant="quiet" keepFocus onClick={skip} className={styles.skip}>
          Skip lesson
        </Button>
        {manual && (
          <Button
            variant="primary"
            keepFocus
            onClick={() => session.tutorialNext()}
            className={styles.next}
          >
            Got it
          </Button>
        )}
      </div>
    </aside>
  );
}
