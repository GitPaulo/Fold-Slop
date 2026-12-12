import type { TableSpec } from './scoring/evaluate';

/** The single folding station. Table top at y = 0, metres. */
export const TABLE: TableSpec = {
  minX: -0.7,
  maxX: 0.7,
  minZ: -0.45,
  maxZ: 0.45,
  topY: 0,
  zone: { x: 0, z: 0, radius: 0.15 },
};

/** Vertical spacing of stacked layers in the simulation (≈ 2 × cloth contact radius). */
export const LAYER_SPACING = 0.0045;
