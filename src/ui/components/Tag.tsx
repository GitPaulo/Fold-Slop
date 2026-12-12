/**
 * The care label: the single container style of the game. A navy band on top, label stock
 * underneath and a stitched inner border. `hang` attaches it to the top edge of the screen.
 */
import type { ElementType, HTMLAttributes, ReactNode } from 'react';
import styles from './Tag.module.css';

export interface TagProps extends HTMLAttributes<HTMLElement> {
  readonly as?: ElementType;
  readonly hang?: boolean;
  readonly tone?: 'label' | 'paper';
  readonly children: ReactNode;
}

export function Tag({
  as: As = 'section',
  hang = false,
  tone = 'label',
  className,
  children,
  ...rest
}: TagProps) {
  const cls = [styles.tag, styles[tone], hang && styles.hang, className].filter(Boolean).join(' ');
  return (
    <As className={cls} {...rest}>
      <div className={styles.band} aria-hidden />
      <div className={styles.stitch}>{children}</div>
    </As>
  );
}
