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

/** How far beyond the table edge, and how high above it, a hand may carry cloth (metres). */
export const REACH = { margin: 0.15, maxHeight: 0.6 } as const;

/**
 * Clamp a hand target to the reachable volume above the table. Returns null for a non-finite
 * target, which must be ignored rather than handed to the solver (it would poison the cloth).
 */
export function clampToReach(
  x: number,
  y: number,
  z: number,
  table: TableSpec = TABLE,
): [number, number, number] | null {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return [
    clamp(x, table.minX - REACH.margin, table.maxX + REACH.margin),
    clamp(y, table.topY + 0.002, table.topY + REACH.maxHeight),
    clamp(z, table.minZ - REACH.margin, table.maxZ + REACH.margin),
  ];
}
