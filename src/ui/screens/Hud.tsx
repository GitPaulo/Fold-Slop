/**
 * The folding HUD. Kept to the screen edges so the cloth stays clear: the goal hangs top
 * centre, Pause and Look around sit top left, and the bottom bar holds the controls legend
 * (or what the hand is doing) and the actions, with Done folding as the main one.
 *
 * HUD buttons keep focus on the table (`keepFocus`), so Space still grabs after a click.
 */
import { useEffect, useState } from 'react';
import { LIFT } from '../../engine/InputController';
import { useGame, useHandView, useSessionView } from '../GameContext';
import { useUi } from '../UiContext';
import { useHoldKey } from '../useHoldKey';
import { useHotkeys } from '../useHotkeys';
import { useKeyboardMode } from '../inputMode';
import { Button } from '../components/Button';
import { FoldDiagram } from '../components/FoldDiagram';
import { Icon } from '../components/Icon';
import { KeyHint } from '../components/KeyHint';
import { Tag } from '../components/Tag';
import { TutorialCard } from '../components/TutorialCard';
import styles from './Hud.module.css';

/** How long R must be held to start over, so a slip can't wipe a fold. */
export const HOLD_TO_RESET_MS = 500;

export function Hud() {
  const game = useGame();
  const { session } = game;
  const view = useSessionView();
  const hand = useHandView();
  const { openHelp } = useUi();
  const [orbit, setOrbit] = useState(game.stage.orbiting);
  const bundle = session.currentBundle();
  const target = bundle?.targets[0];
  const settling = view.phase === 'settling';
  const folding = (view.phase === 'ready' || view.phase === 'playing') && !view.paused;
  const holdingAny = view.handles.length > 0;

  const toggleLook = () => {
    game.toggleCamera();
    setOrbit(game.stage.orbiting);
  };
  const submit = () => session.dispatch({ type: 'submit' });
  const undo = () => session.dispatch({ type: 'undo' });
  const reset = () => session.dispatch({ type: 'reset' });

  useHotkeys(
    {
      Escape: () => session.pause(),
      Enter: submit,
      NumpadEnter: submit,
      KeyU: undo,
      'Ctrl+KeyZ': undo,
      KeyC: () => !holdingAny && toggleLook(),
      KeyH: openHelp,
      F1: openHelp,
    },
    folding,
  );
  // Leaving the tab mid-fold pauses, so nothing happens while the player is away.
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) session.pause();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [session]);

  const resetHold = useHoldKey('KeyR', HOLD_TO_RESET_MS, reset, folding || settling);

  return (
    <>
      <div className={styles.topLeft}>
        <Button
          variant="chip"
          keepFocus
          icon={<Icon name="pause" />}
          onClick={() => session.pause()}
          disabled={!folding}
          keyHint="Esc"
        >
          Pause
        </Button>
        <Button
          variant="chip"
          keepFocus
          icon={<Icon name="eye" />}
          aria-pressed={orbit}
          disabled={!folding || (holdingAny && !orbit)}
          title={holdingAny && !orbit ? 'Let go of the cloth first' : undefined}
          onClick={toggleLook}
          keyHint="C"
        >
          Look around
        </Button>
      </div>

      {bundle && target && (
        <Tag hang className={styles.goal} aria-label="Goal">
          <div className={styles.goalHead}>
            <span className="eyebrow">{view.mode === 'practice' ? 'Practice' : 'Goal'}</span>
            <h2 className={styles.goalTitle} data-testid="hud-title">
              {view.levelTitle}
            </h2>
          </div>
          <div className={styles.goalBody}>
            <FoldDiagram bundle={bundle} size={target.steps.length > 2 ? 40 : 48} />
            <ol className={styles.goalSteps}>
              {target.steps.map((s, i) => (
                <li key={i}>
                  <span className={styles.badge} aria-hidden>
                    {i + 1}
                  </span>
                  {s.label}
                </li>
              ))}
            </ol>
          </div>
        </Tag>
      )}

      {view.best && view.mode === 'challenge' && (
        <div className={styles.topRight}>
          <span className={styles.best}>
            <span className="eyebrow">Best</span>
            <span className={styles.bestValue}>{view.best.quality}%</span>
          </span>
        </div>
      )}

      <div className={styles.bar}>
        {settling ? (
          <Settling />
        ) : (
          <>
            <div className={styles.status} aria-live="polite">
              {hand.holding ? (
                <Holding lift={hand.lift} pins={hand.pins} />
              ) : (
                <Legend pins={hand.pins} />
              )}
            </div>
            <div className={styles.actions}>
              {view.mode === 'practice' && (
                <Button
                  keepFocus
                  icon={<Icon name="undo" />}
                  disabled={!folding || !view.canUndo}
                  onClick={undo}
                  keyHint="U"
                >
                  Undo
                </Button>
              )}
              <Button
                keepFocus
                disabled={!folding}
                onClick={reset}
                progress={resetHold}
                keyHint="hold R"
              >
                {resetHold > 0 ? 'Keep holding' : 'Start over'}
              </Button>
              <Button
                variant="primary"
                keepFocus
                size="lg"
                disabled={!folding || view.phase !== 'playing'}
                sublabel={view.phase === 'ready' ? 'Make a fold first' : undefined}
                onClick={submit}
                keyHint="Enter"
                data-testid="submit"
              >
                Done folding
              </Button>
            </div>
          </>
        )}
      </div>

      <TutorialCard />
    </>
  );
}

function Legend({ pins }: { pins: number }) {
  const keyboard = useKeyboardMode();
  return (
    <ul className={styles.legend} aria-label="Controls">
      {keyboard ? (
        <>
          <li>
            <KeyHint always>Arrows</KeyHint> Move
          </li>
          <li>
            <KeyHint always>Space</KeyHint> Grab
          </li>
          <li>
            <KeyHint always>P</KeyHint> Pin
          </li>
        </>
      ) : (
        <>
          <li>
            <Icon name="mouseLeft" size={20} /> Grab
          </li>
          <li>
            <Icon name="mouseWheel" size={20} /> Lift
          </li>
          <li>
            <Icon name="mouseRight" size={20} /> Pin
          </li>
        </>
      )}
      {pins > 0 && <li className={styles.pins}>Pins {pins} of 2</li>}
    </ul>
  );
}

function Holding({ lift, pins }: { lift: number; pins: number }) {
  const keyboard = useKeyboardMode();
  const share = Math.min(1, Math.max(0, (lift - LIFT.min) / (LIFT.max - LIFT.min)));
  return (
    <div className={styles.holding}>
      <div className={styles.lift}>
        <span className="eyebrow">{keyboard ? 'Q and E' : 'Scroll'}</span>
        <div
          className={styles.gauge}
          role="meter"
          aria-label="Lift"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share * 100)}
        >
          <span style={{ transform: `scaleY(${share})` }} />
        </div>
      </div>
      <p className={styles.holdingText}>
        <strong>Holding.</strong> Let go to lay it down.
      </p>
      {pins > 0 && <span className={styles.pins}>Pins {pins} of 2</span>}
    </div>
  );
}

function Settling() {
  return (
    <div className={styles.settling} role="status" aria-live="polite">
      <span>Letting the cloth settle</span>
      <span className={styles.settleLine} aria-hidden />
    </div>
  );
}
