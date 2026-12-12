import { Kbd, Modal, Stack, Table, Text, Title } from '@mantine/core';

const ROWS: readonly [string, React.ReactNode][] = [
  [
    'Grab and carry',
    <>
      Left mouse drag on the cloth · <Kbd>Space</Kbd> under the reticle
    </>,
  ],
  [
    'Move the hand',
    <>
      Mouse · <Kbd>←</Kbd>
      <Kbd>↑</Kbd>
      <Kbd>→</Kbd>
      <Kbd>↓</Kbd> or <Kbd>W</Kbd>
      <Kbd>A</Kbd>
      <Kbd>S</Kbd>
      <Kbd>D</Kbd>
    </>,
  ],
  [
    'Lift higher / lower',
    <>
      Mouse wheel · <Kbd>E</Kbd> / <Kbd>Q</Kbd>
    </>,
  ],
  [
    'Pin a point (max 2)',
    <>
      Right-click the cloth · <Kbd>P</Kbd>
    </>,
  ],
  ['Let go of everything', <Kbd key="esc">Esc</Kbd>],
  ['Submit for scoring', <Kbd key="enter">Enter</Kbd>],
  ['Start over', <Kbd key="r">R</Kbd>],
  [
    'Undo (practice)',
    <>
      <Kbd>U</Kbd> · <Kbd>Ctrl</Kbd>+<Kbd>Z</Kbd>
    </>,
  ],
  ['Look around', <Kbd key="c">C</Kbd>],
];

export function HelpModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  return (
    <Modal opened={opened} onClose={onClose} title="How to play" centered size="lg">
      <Stack gap="sm">
        <Text size="sm">
          Fold each garment to match the goal diagram. Lift an edge, carry it over and lay it down
          so the edges and corners line up. Smaller, flatter, well-aligned folds score higher;
          folding on the round mat earns a little extra.
        </Text>
        <Title order={5}>Controls</Title>
        <Table withRowBorders={false} verticalSpacing={4}>
          <Table.Tbody>
            {ROWS.map(([action, keys]) => (
              <Table.Tr key={action}>
                <Table.Td>
                  <Text size="sm">{action}</Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{keys}</Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Title order={5}>Scoring</Title>
        <Text size="sm">
          Edge alignment 35% · Fold order 25% · Footprint 20% · Neatness 15% · Placement 5%. A
          missing fold or a layer on the wrong side caps the score below bronze. Medals: bronze 60,
          silver 75, gold 90, perfect 98.
        </Text>
      </Stack>
    </Modal>
  );
}
