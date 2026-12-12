import type { ReasonCode } from '../domain/scoring/types';

export function formatTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const REASON_TEXT: Readonly<Record<ReasonCode, string>> = {
  nan: 'The simulation glitched, so this attempt could not be scored.',
  wrong_topology: 'The garment data did not match the level.',
  off_table: 'Part of the garment ended up off the table.',
  penetration: 'Part of the garment sank into the table.',
  unsettled: 'The cloth was still moving. Let it rest before submitting.',
  missing_fold: 'A fold is missing, so the score is capped below bronze.',
  wrong_layer_order: 'A layer ended up on the wrong side, so the score is capped below bronze.',
};
