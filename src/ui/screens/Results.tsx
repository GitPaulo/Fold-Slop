/**
 * Results, on a label beside the folded cloth (the camera moves the cloth to the left). Three
 * outcomes, each with one obvious next step, focused by default:
 *   medal   → Next level  (Try again, Levels)
 *   miss    → Try again   (Practice this, Levels)
 *   invalid → Keep folding (Try again, Levels)
 * Points and a running timer are not shown: the medal and the % are the reward.
 */
import { useEffect, useRef, useState } from 'react';
import { METRIC_LABELS, type ScoreBreakdown } from '../../domain/scoring/types';
import { useGame, useSessionView } from '../GameContext';
import { useHotkeys } from '../useHotkeys';
import { Button, type ButtonProps } from '../components/Button';
import { Icon } from '../components/Icon';
import { MedalSeal } from '../components/MedalSeal';
import { MEDAL_NAME } from '../medals';
import { Tag } from '../components/Tag';
import { formatTime } from '../format';
import { nextMedal, resultCopy } from '../resultCopy';
import styles from './Results.module.css';

const BRONZE_AT = 60;
/**
 * The result ignores input for a moment, so a double-click on Done folding or a key still held
 * from folding can't skip it before the player has seen it.
 */
const ARM_MS = 400;

interface Action extends Pick<ButtonProps, 'sublabel' | 'keyHint'> {
  readonly label: string;
  readonly run: () => void;
  readonly testId?: string;
}

export function Results({ onLevels }: { onLevels: () => void }) {
  const { result } = useSessionView();
  return result ? <ResultsPanel r={result} onLevels={onLevels} /> : null;
}

function ResultsPanel({ r, onLevels }: { r: ScoreBreakdown; onLevels: () => void }) {
  const game = useGame();
  const { session } = game;
  const view = useSessionView();
  const shown = useCountUp(r.valid ? r.quality : 0, !game.reducedMotion());
  const primaryRef = useRef<HTMLButtonElement>(null);
  const armed = useArmed(ARM_MS, () => primaryRef.current?.focus());

  const copy = resultCopy(r);
  const challenge = view.mode === 'challenge';
  const nextId = challenge && copy.outcome === 'medal' ? session.nextLevelId() : null;
  const nextTitle = session.levels().find((l) => l.id === nextId)?.title;
  const levelId = view.levelId;

  const tryAgain: Action = {
    label: 'Try again',
    keyHint: 'R',
    run: () => session.dispatch({ type: 'reset' }),
  };
  const keepFolding: Action = {
    label: 'Keep folding',
    run: () => session.dispatch({ type: 'continue' }),
  };
  const levels: Action = { label: 'Levels', keyHint: 'Esc', run: onLevels };

  let actions: Action[];
  if (copy.outcome === 'invalid') actions = [keepFolding, tryAgain, levels];
  else if (!challenge) actions = [tryAgain, keepFolding, levels];
  else if (copy.outcome === 'medal' && nextId)
    actions = [
      {
        label: 'Next level',
        sublabel: nextTitle,
        keyHint: 'N',
        testId: 'next-level',
        run: () => void session.start(nextId, 'challenge'),
      },
      tryAgain,
      levels,
    ];
  else if (copy.outcome === 'miss' && levelId)
    actions = [
      tryAgain,
      { label: 'Practice this', run: () => void session.start(levelId, 'practice') },
      levels,
    ];
  else actions = [tryAgain, levels];

  const [primary, ...rest] = actions;
  const keys: Record<string, () => void> = {
    KeyR: tryAgain.run,
    Escape: onLevels,
    Enter: primary!.run,
    NumpadEnter: primary!.run,
  };
  if (nextId) keys.KeyN = actions[0]!.run;
  useHotkeys(keys, armed);

  const showNewBest = view.newBest && challenge && r.medal !== 'none';
  const next = nextMedal(r.quality);
  const label =
    copy.outcome === 'invalid'
      ? 'Not scored'
      : `${copy.title} ${r.quality}%${r.medal === 'none' ? '' : `, ${MEDAL_NAME[r.medal]}`}`;

  return (
    <div className={styles.root}>
      <Tag
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label={`Result: ${label}`}
        data-testid="results"
        data-outcome={copy.outcome}
      >
        <div className={styles.head}>
          <span className="eyebrow">{view.levelTitle}</span>
          <span className={styles.time}>
            <Icon name="clock" size={14} label="Time" />
            {formatTime(session.elapsedMs())}
          </span>
        </div>

        {copy.outcome === 'medal' ? (
          <div className={styles.hero}>
            <MedalSeal medal={r.medal} size={112} stamp={!game.reducedMotion()} />
            <div>
              <h2 className={styles.title}>{copy.title}</h2>
              <p className={styles.score} data-testid="quality" data-value={r.quality}>
                {shown}%
              </p>
              <div className={styles.meta}>
                {showNewBest && <span className={styles.newBest}>New best</span>}
                {next && (
                  <span className={styles.nextMedal}>
                    {MEDAL_NAME[next.medal]} at {next.at}
                  </span>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div>
            <h2 className={styles.title}>{copy.title}</h2>
            {copy.line && <p className={styles.line}>{copy.line}</p>}
            {copy.outcome === 'miss' && <MissBar result={r} shown={shown} />}
          </div>
        )}

        {copy.tip && (
          <div className={styles.tip}>
            <span className="eyebrow">{copy.tipLabel}</span>
            {copy.tipMetric && (
              <p className={styles.tipTitle}>
                {METRIC_LABELS[copy.tipMetric]}
                <span className={styles.tipScore}>
                  {Math.round(r.metrics[copy.tipMetric] * 100)}
                </span>
              </p>
            )}
            <p className={styles.tipText}>{copy.tip}</p>
          </div>
        )}

        <div className={styles.actions} data-armed={armed}>
          <Button
            variant="primary"
            size="lg"
            ref={primaryRef}
            fullWidth
            sublabel={primary!.sublabel}
            onClick={primary!.run}
            keyHint={primary!.keyHint ?? 'Enter'}
            data-testid={primary!.testId}
          >
            {primary!.label}
          </Button>
          <div className={styles.secondary}>
            {rest.map((a, i) => (
              <Button
                key={a.label}
                variant={i === 0 && rest.length > 1 ? 'secondary' : 'quiet'}
                onClick={a.run}
                keyHint={a.keyHint}
                data-testid={a.testId}
              >
                {a.label}
              </Button>
            ))}
          </div>
        </div>
      </Tag>
    </div>
  );
}

function MissBar({ result, shown }: { result: ScoreBreakdown; shown: number }) {
  return (
    <div className={styles.miss}>
      <p className={styles.missScore} data-testid="quality" data-value={result.quality}>
        {shown}%
      </p>
      <div
        className={styles.bar}
        role="meter"
        aria-label="Fold quality"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={result.quality}
      >
        <span className={styles.barFill} style={{ transform: `scaleX(${shown / 100})` }} />
        <span className={styles.barMark} style={{ left: `${BRONZE_AT}%` }} />
      </div>
      <span className={styles.barLabel} style={{ left: `${BRONZE_AT}%` }}>
        Bronze at {BRONZE_AT}
      </span>
    </div>
  );
}

/** False for `ms` after mount, then true (and `onArm` runs once). */
function useArmed(ms: number, onArm: () => void): boolean {
  const [armed, setArmed] = useState(false);
  const arm = useRef(onArm);
  useEffect(() => {
    arm.current = onArm;
  });
  useEffect(() => {
    const id = setTimeout(() => {
      setArmed(true);
      arm.current();
    }, ms);
    return () => clearTimeout(id);
  }, [ms]);
  return armed;
}

/** Counts up to `target` once, quickly. Shows the final value straight away without motion. */
function useCountUp(target: number, animate: boolean): number {
  const [value, setValue] = useState(animate ? 0 : target);
  useEffect(() => {
    if (!animate) {
      setValue(target);
      return;
    }
    const start = performance.now();
    const ms = 700;
    let raf = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, (now - start) / ms);
      setValue(Math.round(target * (1 - Math.pow(1 - t, 3))));
      if (t < 1) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [target, animate]);
  return value;
}
