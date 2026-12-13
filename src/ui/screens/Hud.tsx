/**
 * The folding HUD. Kept to the screen edges so the cloth stays clear: the goal hangs top
 * centre, Pause and Look around sit top left, and the bottom bar holds the controls legend
 * (or what the hand is doing) and the actions, with Done folding as the main one.
 *
 * HUD buttons keep focus on the table (`keepFocus`), so Space still grabs after a click.
 *
 * On touch screens the legend becomes lift and pin buttons: a finger can't scroll a wheel or
 * right-click. On phones the corner buttons shrink to icons and the bar stacks.
 */
import { useEffect, useState } from 'react';
import { LIFT, type HandView } from '../../engine/InputController';
import { useGame, useHandView, useSessionView } from '../GameContext';
import { useUi } from '../UiContext';
import { useHoldKey } from '../useHoldKey';
import { useHotkeys } from '../useHotkeys';
import { medalFor } from '../../domain/scoring/types';
import { MedalSeal } from '../components/MedalSeal';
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
  const { openHelp, touch } = useUi();
  const [orbit, setOrbit] = useState(game.stage.orbiting);
  const bundle = session.currentBundle();
  const target = bundle?.targets[0];
  const settling = view.phase === 'settling';
  const folding = (view.phase === 'ready' || view.phase === 'playing') && !view.paused;
  const holdingAny = view.handles.length > 0;
  const bestMedal = view.best ? medalFor(view.best.quality) : 'none';

  const toggleLook = () => {
    game.toggleCamera();
    setOrbit(game.stage.orbiting);
  };
  const submit = () => session.dispatch({ type: 'submit' });
  const undo = () => session.dispatch({ type: 'undo' });
  const reset = () => session.dispatch({ type: 'reset' });
  // Reading the help is not folding time: pause first, as Esc does, so the clock stops.
  const help = () => {
    session.pause();
    openHelp();
  };

  useHotkeys(
    {
      Escape: () => session.pause(),
      Enter: submit,
      NumpadEnter: submit,
      KeyU: undo,
      'Ctrl+KeyZ': undo,
      KeyC: () => !holdingAny && toggleLook(),
      KeyH: help,
      F1: help,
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

  // Only while folding: during settling the Start over button and its hold progress are hidden.
  const resetHold = useHoldKey('KeyR', HOLD_TO_RESET_MS, reset, folding);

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
          compact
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
          compact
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
            {bestMedal !== 'none' && <MedalSeal medal={bestMedal} size={28} />}
            <span className="eyebrow">Best</span>
            <span className={styles.bestValue}>{view.best.quality}%</span>
          </span>
        </div>
      )}

      <div className={styles.bar}>
        {/* In the bar so phones can stack it above the controls; elsewhere it floats left. */}
        <TutorialCard />
        {settling ? (
          <Settling />
        ) : (
          <>
            {touch && !orbit ? (
              <TouchControls hand={hand} enabled={folding} />
            ) : (
              <div className={styles.status} aria-live="polite">
                {orbit ? (
                  <strong>
                    {touch ? 'Drag to turn, pinch to zoom.' : 'Drag to rotate.'} Turn off Look
                    around to fold.
                  </strong>
                ) : hand.holding ? (
                  <Holding lift={hand.lift} pins={hand.pins} keyboard={hand.keyboard} />
                ) : (
                  <Legend pins={hand.pins} />
                )}
              </div>
            )}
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
    </>
  );
}

function Legend({ pins }: { pins: number }) {
  const { showShortcuts } = useUi();
  return (
    <ul className={styles.legend} aria-label="Controls">
      {showShortcuts && (
        <li>
          <KeyHint>Arrows</KeyHint> Move
        </li>
      )}
      <li>
        <Icon name="mouseLeft" size={20} /> Grab {showShortcuts && <KeyHint>Space</KeyHint>}
      </li>
      <li>
        <Icon name="mouseWheel" size={20} /> Lift {showShortcuts && <KeyHint>Q / E</KeyHint>}
      </li>
      <li>
        <Icon name="mouseRight" size={20} /> Pin {showShortcuts && <KeyHint>P</KeyHint>}
      </li>
      {pins > 0 && <li className={styles.pins}>Pins {pins} of 2</li>}
    </ul>
  );
}

function Holding({ lift, pins, keyboard }: { lift: number; pins: number; keyboard: boolean }) {
  const { showShortcuts } = useUi();
  const share = Math.min(1, Math.max(0, (lift - LIFT.min) / (LIFT.max - LIFT.min)));
  return (
    <div className={styles.holding}>
      <div className={styles.lift}>
        <span className="eyebrow">Lift</span>
        <Icon name="mouseWheel" size={20} />
        {showShortcuts && <KeyHint>Q / E</KeyHint>}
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
        <strong>Holding.</strong> {keyboard ? 'Press Space to release.' : 'Let go to lay it down.'}
      </p>
      {pins > 0 && <span className={styles.pins}>Pins {pins} of 2</span>}
    </div>
  );
}

/**
 * Touch controls in place of the legend: pin mode and lift. Lift buttons work while held (and
 * a second finger sliding on the table does the same). Pointer handlers rather than click, so a
 * second finger can press them while the first one carries the cloth.
 */
function TouchControls({ hand, enabled }: { hand: HandView; enabled: boolean }) {
  const { input } = useGame();
  const share = Math.min(1, Math.max(0, (hand.lift - LIFT.min) / (LIFT.max - LIFT.min)));
  const canLift = enabled && hand.holding;
  const liftButton = (dir: -1 | 1) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      // A tap is one step; holding keeps going.
      input.nudgeLift(dir);
      input.setLiftRate(dir);
    },
    onPointerUp: () => input.setLiftRate(0),
    onPointerCancel: () => input.setLiftRate(0),
    onLostPointerCapture: () => input.setLiftRate(0),
    // Keyboard and switch access: a click with no pointer behind it is one step.
    onClick: (e: React.MouseEvent) => {
      if (e.detail === 0) input.nudgeLift(dir);
    },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  return (
    <div className={`${styles.status} ${styles.touch}`}>
      <p className={styles.touchText} aria-live="polite">
        {hand.pinMode ? (
          'Tap the cloth to pin it, or tap a pin to take it out.'
        ) : hand.holding ? (
          <>
            <strong>Holding.</strong> Lift with the arrows or slide a second finger up. Let go to
            lay it down.
          </>
        ) : (
          'Touch and drag the cloth to fold it.'
        )}
      </p>
      <div className={styles.touchButtons}>
        <Button
          variant="chip"
          keepFocus
          icon={<Icon name="pin" size={20} />}
          aria-pressed={hand.pinMode}
          disabled={!enabled}
          onClick={() => input.setPinMode(!hand.pinMode)}
          sublabel={hand.pins > 0 ? `${hand.pins} of 2` : undefined}
          className={styles.pinButton}
        >
          Pin
        </Button>
        <div className={styles.liftGroup} role="group" aria-label="Lift">
          <Button
            variant="chip"
            keepFocus
            aria-label="Lower"
            disabled={!canLift}
            className={styles.liftButton}
            {...liftButton(-1)}
          >
            <Icon name="down" size={22} />
          </Button>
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
          <Button
            variant="chip"
            keepFocus
            aria-label="Lift higher"
            disabled={!canLift}
            className={styles.liftButton}
            {...liftButton(1)}
          >
            <Icon name="up" size={22} />
          </Button>
        </div>
      </div>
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
