/** How to play: the goal in one line, controls by device, and what a medal takes. */
import { Modal } from '@mantine/core';
import type { ReactNode } from 'react';
import { MEDAL_THRESHOLDS } from '../../domain/scoring/types';
import { Icon } from './Icon';
import { KeyHint } from './KeyHint';
import { MEDAL_NAME } from '../medals';
import { MedalSeal } from './MedalSeal';
import styles from './HelpModal.module.css';

const k = (key: string) => <KeyHint always>{key}</KeyHint>;

const CONTROLS: readonly [action: string, mouse: ReactNode, keys: ReactNode][] = [
  [
    'Grab and carry',
    <>
      <Icon name="mouseLeft" size={18} /> Hold and drag
    </>,
    <>{k('Space')} then move</>,
  ],
  [
    'Move the hand',
    'Move the mouse',
    <>
      {k('Arrows')} or {k('WASD')}
    </>,
  ],
  [
    'Lift higher or lower',
    <>
      <Icon name="mouseWheel" size={18} /> Scroll
    </>,
    <>
      {k('E')} {k('Q')}
    </>,
  ],
  [
    'Pin a spot (up to 2)',
    <>
      <Icon name="mouseRight" size={18} /> Right-click
    </>,
    k('P'),
  ],
  ['Done folding', 'On screen', k('Enter')],
  ['Start over', 'On screen', k('hold R')],
  [
    'Undo (practice)',
    'On screen',
    <>
      {k('U')} or {k('Ctrl Z')}
    </>,
  ],
  ['Look around', 'On screen', k('C')],
  ['Pause', 'On screen', k('Esc')],
];

export function HelpModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  return (
    <Modal opened={opened} onClose={onClose} title="How to play" size="lg">
      <p className={styles.goal}>
        Fold the cloth to match the goal. Lift an edge, carry it over and lay it down so the edges
        meet.
      </p>

      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">
              <span className="visually-hidden">Action</span>
            </th>
            <th scope="col">Mouse</th>
            <th scope="col">Keyboard</th>
          </tr>
        </thead>
        <tbody>
          {CONTROLS.map(([action, mouse, keys]) => (
            <tr key={action}>
              <th scope="row">{action}</th>
              <td>{mouse}</td>
              <td>{keys}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3 className={styles.heading}>Medals</h3>
      <p className={styles.note}>Neat, flat folds with lined-up edges score highest.</p>
      <ul className={styles.medals}>
        {[...MEDAL_THRESHOLDS].reverse().map(([medal, min]) => (
          <li key={medal}>
            <MedalSeal medal={medal} size={26} decorative />
            <span>{MEDAL_NAME[medal]}</span>
            <span className={styles.min}>{min}%</span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
