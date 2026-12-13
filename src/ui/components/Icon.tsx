/** Inline stroke icons drawn in the current text colour. Decorative unless given a label. */
import type { SVGProps } from 'react';

const PATHS = {
  pause: <path d="M6 4v12M14 4v12" strokeWidth="3.2" strokeLinecap="round" />,
  eye: (
    <>
      <path d="M2 10c2.2-3.6 4.9-5.4 8-5.4s5.8 1.8 8 5.4c-2.2 3.6-4.9 5.4-8 5.4S4.2 13.6 2 10Z" />
      <circle cx="10" cy="10" r="2.4" fill="currentColor" stroke="none" />
    </>
  ),
  help: (
    <>
      <circle cx="10" cy="10" r="8" />
      <path d="M7.6 7.8a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.5" />
      <circle cx="10" cy="14.4" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  settings: (
    <>
      <path d="M3 6h14M3 14h14" />
      <circle cx="7.5" cy="6" r="2.2" fill="var(--fs-paper)" />
      <circle cx="12.5" cy="14" r="2.2" fill="var(--fs-paper)" />
    </>
  ),
  back: <path d="M12.5 4 6.5 10l6 6" strokeWidth="2.2" />,
  code: <path d="M7 5.5 2.5 10 7 14.5M13 5.5l4.5 4.5-4.5 4.5M11.2 4 8.8 16" />,
  clock: (
    <>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 5.5V10l3 2" />
    </>
  ),
  lock: (
    <>
      <rect x="4" y="9" width="12" height="9" rx="1.6" fill="currentColor" />
      <path d="M6.8 9V6.6a3.2 3.2 0 0 1 6.4 0V9" strokeWidth="2.2" />
    </>
  ),
  check: <path d="m4.5 10.5 3.5 3.5 7.5-8" strokeWidth="2.4" />,
  undo: <path d="M7 5 3.5 8.5 7 12M4 8.5h8a4.5 4.5 0 0 1 0 9H9" />,
  up: <path d="M10 16.5v-13M4.5 9 10 3.5 15.5 9" strokeWidth="2.2" />,
  down: <path d="M10 3.5v13M4.5 11l5.5 5.5 5.5-5.5" strokeWidth="2.2" />,
  pin: (
    <>
      <path d="M10.4 9.6 3.5 16.5" strokeWidth="2" />
      <circle cx="12.6" cy="7.4" r="3.6" fill="var(--fs-accent)" stroke="none" />
    </>
  ),
  touch: (
    <>
      <circle cx="10" cy="10" r="7" strokeDasharray="2.2 2.4" />
      <circle cx="10" cy="10" r="3" fill="var(--fs-accent)" stroke="none" />
    </>
  ),
  mouseLeft: (
    <>
      <rect x="5" y="2" width="10" height="16" rx="5" />
      <path d="M10 2v6H5V7a5 5 0 0 1 5-5Z" fill="var(--fs-accent)" stroke="none" />
    </>
  ),
  mouseWheel: (
    <>
      <rect x="5" y="2" width="10" height="16" rx="5" />
      <rect x="8.8" y="4.5" width="2.4" height="5" rx="1.2" fill="var(--fs-accent)" stroke="none" />
    </>
  ),
  mouseRight: (
    <>
      <rect x="5" y="2" width="10" height="16" rx="5" />
      <path d="M10 2v6h5V7a5 5 0 0 0-5-5Z" fill="var(--fs-accent)" stroke="none" />
    </>
  ),
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 18,
  label,
  ...rest
}: { name: IconName; size?: number; label?: string } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}
