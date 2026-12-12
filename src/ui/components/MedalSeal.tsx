/**
 * Medals as pressed seals. Perfect inverts to navy with a gold ring, so every medal differs in
 * lightness as well as hue. `stamp` plays the one-shot stamp-down animation.
 */
import type { Medal } from '../../domain/scoring/types';
import { MEDAL_NAME } from '../medals';
import styles from './MedalSeal.module.css';

export function MedalSeal({
  medal,
  size = 96,
  value,
  stamp = false,
  decorative = false,
}: {
  medal: Medal;
  size?: number;
  /** Optional number in the middle (e.g. best %). */
  value?: number;
  stamp?: boolean;
  /** Hide from assistive tech when nearby text already says it. */
  decorative?: boolean;
}) {
  // Below this size the name is unreadable, so the seal is colour and shape only.
  const named = size >= 48;
  const cls = [styles.seal, styles[medal], stamp && styles.stamp].filter(Boolean).join(' ');
  return (
    <span
      className={cls}
      style={{ width: size, height: size, fontSize: Math.max(9, size * 0.11) }}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative || undefined}
      aria-label={
        decorative
          ? undefined
          : value === undefined
            ? MEDAL_NAME[medal]
            : `${MEDAL_NAME[medal]}, ${value}%`
      }
    >
      {named && <span className={styles.name}>{MEDAL_NAME[medal]}</span>}
      {named && value !== undefined && medal !== 'none' && (
        <span className={styles.value} style={{ fontSize: size * 0.27 }}>
          {value}
        </span>
      )}
    </span>
  );
}
