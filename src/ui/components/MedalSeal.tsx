/** Ribbon and pressed metal face. Emblems distinguish tiers even without colour. */
import { useId } from 'react';
import type { Medal } from '../../domain/scoring/types';
import { MEDAL_NAME } from '../medals';
import styles from './MedalSeal.module.css';

const star = 'M0 -22 6 -7 22 -6 10 5 14 21 0 12 -14 21 -10 5 -22 -6 -6 -7Z';

const emblems = {
  bronze: <path d={star} />,
  silver: (
    <path d="M-10 -21 Q-7 -6 4 -4 Q-7 0 -10 16 Q-13 0 -25 -4 Q-13 -6 -10 -21 M11 -9 Q14 3 24 5 Q14 8 11 21 Q8 8 -1 5 Q8 3 11 -9" />
  ),
  gold: (
    <>
      <path d={star} transform="translate(0 -8) scale(.68)" />
      <path d={star} transform="translate(-14 11) scale(.45)" />
      <path d={star} transform="translate(14 11) scale(.45)" />
    </>
  ),
  perfect: <path d="M-24 -13 -12 -4 0 -21 12 -4 24 -13 18 10 -18 10Z M-17 14H17V19H-17Z" />,
};

export function MedalSeal({
  medal,
  size = 96,
  stamp = false,
  decorative = false,
}: {
  medal: Medal;
  size?: number;
  stamp?: boolean;
  decorative?: boolean;
}) {
  const id = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 108"
      className={[styles.seal, styles[medal], stamp && styles.stamp].filter(Boolean).join(' ')}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : MEDAL_NAME[medal]}
      focusable="false"
    >
      {medal === 'none' ? (
        <circle
          cx="50"
          cy="54"
          r="40"
          fill="none"
          stroke="var(--fs-stitch)"
          strokeWidth="5"
          strokeDasharray="9 5"
        />
      ) : (
        <>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2=".65" y2="1">
              <stop stopColor="var(--shine)" />
              <stop offset=".38" stopColor="var(--fill)" />
              <stop offset=".52" stopColor="var(--shine)" />
              <stop offset="1" stopColor="var(--fill)" />
            </linearGradient>
          </defs>
          <path
            fill="var(--fs-ink)"
            d="M26 60 10 101 30 96 42 108 54 69 60 108 72 96 91 101 74 60Z"
          />
          <path fill="var(--fill)" d="m29 71-9 24 5-2 8-21m38 0 9 23-5-2-8-21" />
          <circle cx="50" cy="46" r="44" fill="var(--ring)" />
          <circle
            cx="50"
            cy="43"
            r="41"
            fill={`url(#${id})`}
            stroke="var(--ring)"
            strokeWidth="2.5"
          />
          <circle
            cx="50"
            cy="43"
            r="33"
            fill={medal === 'perfect' ? 'var(--fs-ink)' : 'var(--fill)'}
            stroke="var(--ring)"
            strokeWidth="2.5"
          />
          {size >= 40 && (
            <circle
              cx="50"
              cy="43"
              r="37"
              fill="none"
              stroke="var(--ring)"
              strokeWidth="2.5"
              strokeDasharray="2 6.02"
            />
          )}
          <g transform="translate(50 43)" fill="currentColor">
            {emblems[medal]}
          </g>
        </>
      )}
    </svg>
  );
}
