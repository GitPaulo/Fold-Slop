/**
 * How to play: the goal in one line, controls by device, and what a medal takes. Touch players
 * see a Touch column; mouse players see Mouse and Keyboard. Full screen on phones.
 */
import { Modal } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import type { ReactNode } from 'react';
import { Icon } from './Icon';
import { KeyHint } from './KeyHint';
import { MedalTargets } from './Medals';
import { useUi } from '../UiContext';
import modal from './Modal.module.css';
import styles from './HelpModal.module.css';

const k = (key: string) => <KeyHint>{key}</KeyHint>;

const CONTROLS: readonly [action: string, mouse: ReactNode, keys: ReactNode, touch: ReactNode][] = [
  [
    'Grab and carry',
    <>
      <Icon name="mouseLeft" size={18} /> Hold and drag
    </>,
    <>{k('Space')} then move</>,
    <>
      <Icon name="touch" size={18} /> Touch, hold and drag
    </>,
  ],
  [
    'Move the hand',
    'Move the mouse',
    <>
      {k('Arrows')} or {k('WASD')}
    </>,
    'Keep your finger down and slide',
  ],
  [
    'Lift higher or lower',
    <>
      <Icon name="mouseWheel" size={18} /> Scroll
    </>,
    <>
      {k('E')} {k('Q')}
    </>,
    <>
      <Icon name="up" size={18} />
      <Icon name="down" size={18} /> buttons, or slide a second finger up or down
    </>,
  ],
  [
    'Pin a spot (up to 2)',
    <>
      <Icon name="mouseRight" size={18} /> Right-click
    </>,
    k('P'),
    <>
      <Icon name="pin" size={18} /> Pin, then tap the cloth
    </>,
  ],
  ['Done folding', 'On screen', k('Enter'), 'On screen'],
  ['Start over', 'On screen', k('hold R'), 'On screen'],
  [
    'Undo (practice)',
    'On screen',
    <>
      {k('U')} or {k('Ctrl Z')}
    </>,
    'On screen',
  ],
  ['Look around', 'On screen', k('C'), 'Eye button, then drag; pinch to zoom'],
  ['Pause', 'On screen', k('Esc'), 'Pause button'],
];

export function HelpModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { touch } = useUi();
  const phone = useMediaQuery('(max-width: 600px)') ?? false;
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title="How to play"
      size="lg"
      centered
      fullScreen={phone}
      closeButtonProps={{ 'aria-label': 'Close help' }}
      classNames={modal}
    >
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
            {touch ? (
              <th scope="col">Touch</th>
            ) : (
              <>
                <th scope="col">Mouse</th>
                <th scope="col">Keyboard</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {CONTROLS.map(([action, mouse, keys, finger]) => (
            <tr key={action}>
              <th scope="row">{action}</th>
              {touch ? (
                <td>{finger}</td>
              ) : (
                <>
                  <td>{mouse}</td>
                  <td>{keys}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>

      <h3 className={styles.heading}>Medals</h3>
      <p className={styles.note}>Neat, flat folds with lined-up edges score highest.</p>
      <MedalTargets />
    </Modal>
  );
}
