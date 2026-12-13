/** Numeric X/Z buckets. Preserve vertex order within each cell for equal-distance ties. */
export function vertexGrid(
  positions: Float32Array,
  cell: number,
  include?: (i: number) => boolean,
): Map<number, Map<number, number[]>> {
  const grid = new Map<number, Map<number, number[]>>();
  for (let i = 0; i < positions.length / 3; i++) {
    if (include && !include(i)) continue;
    const x = Math.floor(positions[i * 3]! / cell);
    const z = Math.floor(positions[i * 3 + 2]! / cell);
    let column = grid.get(x);
    if (!column) {
      column = new Map();
      grid.set(x, column);
    }
    const bucket = column.get(z);
    if (bucket) bucket.push(i);
    else column.set(z, [i]);
  }
  return grid;
}
