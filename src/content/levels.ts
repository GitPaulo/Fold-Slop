import type { LevelDef } from '../domain/progression/levels';

/**
 * Challenge list, in play order. Validated against LevelDef and the garment catalogue by
 * `catalog.ts` (and the content tests).
 */
export const LEVELS: readonly LevelDef[] = [
  {
    id: 'first-fold',
    garmentId: 'handkerchief',
    profiles: ['half'],
    title: 'First fold',
    blurb: 'Fold a handkerchief neatly in half. Edges together, corners matched.',
    colour: 'sky',
    spawn: { yawDeg: 0, offset: 0 },
    requires: [],
    tutorial: [
      {
        title: 'Grab the cloth',
        body: 'Press and hold the left mouse button on the right edge of the handkerchief. (Keyboard: arrows move the hand, Space grabs.)',
        waitFor: 'grab',
      },
      {
        title: 'Lift and carry',
        body: 'Keep holding and move over to the left edge. Scroll the wheel (or Q/E) to lift higher so the cloth clears the table.',
        waitFor: 'release',
      },
      {
        title: 'Match the edges',
        body: 'Drop it so the edges line up. Grab again to nudge corners. Right-click pins a point to the table while you adjust.',
        waitFor: 'fold',
      },
      {
        title: 'Submit',
        body: 'Happy with it? Press Submit (or Enter). The cloth settles, then your fold is scored.',
        waitFor: 'submit',
      },
    ],
  },
  {
    id: 'pocket-square',
    garmentId: 'handkerchief',
    profiles: ['quarters'],
    title: 'Pocket square',
    blurb: 'Fold the handkerchief into quarters: in half, then in half again.',
    colour: 'rose',
    spawn: { yawDeg: 8, offset: 0.03 },
    requires: ['first-fold'],
  },
  {
    id: 'hand-towel',
    garmentId: 'hand-towel',
    profiles: ['half-half'],
    title: 'Hand towel',
    blurb: 'A thicker terry towel. Fold it in half, then in half again.',
    colour: 'sage',
    spawn: { yawDeg: 10, offset: 0.04 },
    requires: ['first-fold'],
  },
];
