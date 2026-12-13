/**
 * The one button. Variants set the hierarchy: one `primary` per screen (the action players use
 * most), `secondary` for the next most likely, `quiet` for everything else. `chip` is for the
 * small utility buttons that sit in screen corners over the table.
 *
 * `keepFocus` stops a mouse click from moving focus onto the button. Used over the table, so
 * Space keeps grabbing cloth instead of re-pressing the last button clicked.
 */
import { useContext, type ButtonHTMLAttributes, type ReactNode, type Ref } from 'react';
import { KeyHint } from './KeyHint';
import { UiContext } from '../UiContext';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'chip' | 'onDark';
export type ButtonSize = 'md' | 'lg' | 'xl';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /** Second line under the label, e.g. the level a "Continue" button resumes. */
  readonly sublabel?: ReactNode | undefined;
  readonly icon?: ReactNode;
  /** Trailing visual, e.g. a mini fold diagram. */
  readonly trailing?: ReactNode;
  /** A hint for the shortcut, independent of the last input device. */
  readonly keyHint?: string | undefined;
  /** 0..1 fill for hold-to-confirm. */
  readonly progress?: number;
  readonly keepFocus?: boolean;
  readonly fullWidth?: boolean;
  /** On small screens show only the icon; the label stays as the accessible name. */
  readonly compact?: boolean;
  readonly ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  sublabel,
  icon,
  trailing,
  keyHint,
  progress = 0,
  keepFocus = false,
  fullWidth = false,
  compact = false,
  className,
  children,
  type = 'button',
  onMouseDown,
  ...rest
}: ButtonProps) {
  // Boot and GPU error screens can also use Button outside the game overlay.
  const hint = useContext(UiContext)?.showShortcuts ? keyHint : undefined;
  const cls = [
    styles.button,
    styles[variant],
    styles[size],
    fullWidth && styles.full,
    compact && styles.compact,
    sublabel && styles.stacked,
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      type={type}
      className={cls}
      onMouseDown={(e) => {
        if (keepFocus) e.preventDefault();
        onMouseDown?.(e);
      }}
      {...rest}
    >
      {progress > 0 && (
        <span className={styles.fill} style={{ transform: `scaleX(${progress})` }} aria-hidden />
      )}
      {icon && <span className={styles.icon}>{icon}</span>}
      <span className={styles.text}>
        <span className={styles.label}>{children}</span>
        {sublabel && <span className={styles.sublabel}>{sublabel}</span>}
      </span>
      {(trailing || hint) && (
        <span className={styles.trailing}>
          {trailing}
          {hint && <KeyHint decorative>{hint}</KeyHint>}
        </span>
      )}
    </button>
  );
}
