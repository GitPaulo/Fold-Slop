import { medalFor } from '../../domain/scoring/types';
import { MEDAL_NAME, MEDAL_STEPS } from '../medals';
import type { Progress } from '../progress';
import { MedalSeal } from './MedalSeal';
import styles from './Medals.module.css';

/** One medal per challenge. Upgrades replace a lower tier instead of inflating the total. */
export function MedalSummary({ progress }: { progress: Progress }) {
  return (
    <div className={styles.summary} aria-label="Challenge medals" role="group">
      <strong>
        {progress.medals} of {progress.total} medals
      </strong>
      {MEDAL_STEPS.map(([medal]) => (
        <span key={medal} className={styles.count} title={MEDAL_NAME[medal]}>
          <MedalSeal medal={medal} size={26} />
          {progress.counts[medal]}
        </span>
      ))}
    </div>
  );
}

export function MedalTargets({ quality }: { quality?: number | undefined }) {
  const best = quality === undefined ? 'none' : medalFor(quality);
  return (
    <ol className={styles.targets} aria-label="Medal thresholds">
      {MEDAL_STEPS.map(([medal, min]) => (
        <li key={medal} aria-current={medal === best ? 'true' : undefined}>
          <MedalSeal medal={medal} size={34} decorative />
          <span>{MEDAL_NAME[medal]}</span>
          <strong>{min}%</strong>
        </li>
      ))}
    </ol>
  );
}
