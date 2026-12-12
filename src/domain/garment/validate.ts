/**
 * Content gate for simulation geometry. Every garment must pass these checks before it can
 * enter the catalogue (enforced by unit tests and again at load time).
 */
import type { GarmentGeometry } from './mesh';

export interface GeometryIssue {
  readonly check:
    | 'finite'
    | 'index-range'
    | 'degenerate'
    | 'winding'
    | 'non-manifold'
    | 'unreferenced'
    | 'disconnected'
    | 'boundary-loop'
    | 'seam-duplicate'
    | 'rest-overlap'
    | 'quality'
    | 'budget';
  readonly message: string;
}

export interface GeometryReport {
  readonly valid: boolean;
  readonly issues: readonly GeometryIssue[];
  readonly stats: {
    readonly vertices: number;
    readonly triangles: number;
    readonly minAngleDeg: number;
    readonly boundaryLoops: number;
  };
}

export const VERTEX_BUDGET = { min: 150, max: 3500 } as const;
const MIN_ANGLE_DEG = 14;

export function validateGeometry(g: GarmentGeometry): GeometryReport {
  const issues: GeometryIssue[] = [];
  const push = (check: GeometryIssue['check'], message: string) => {
    if (issues.filter((i) => i.check === check).length < 5) issues.push({ check, message });
  };
  const n = g.vertexCount;
  const P = g.positions;
  const T = g.triangles;

  for (let i = 0; i < P.length; i++) if (!Number.isFinite(P[i]!)) push('finite', `position[${i}]`);
  if (n < VERTEX_BUDGET.min || n > VERTEX_BUDGET.max)
    push('budget', `${n} vertices outside ${VERTEX_BUDGET.min}–${VERTEX_BUDGET.max}`);

  const used = new Uint8Array(n);
  const edgeUse = new Map<number, number>();
  const key = (a: number, b: number) => (a < b ? a * n + b : b * n + a);
  let minAngle = 180;

  for (let t = 0; t < T.length; t += 3) {
    const a = T[t]!;
    const b = T[t + 1]!;
    const c = T[t + 2]!;
    if (a >= n || b >= n || c >= n) {
      push('index-range', `triangle ${t / 3}`);
      continue;
    }
    if (a === b || b === c || a === c) push('degenerate', `triangle ${t / 3} repeats a vertex`);
    used[a] = used[b] = used[c] = 1;
    const ux = P[b * 3]! - P[a * 3]!;
    const uz = P[b * 3 + 2]! - P[a * 3 + 2]!;
    const vx = P[c * 3]! - P[a * 3]!;
    const vz = P[c * 3 + 2]! - P[a * 3 + 2]!;
    const ny = uz * vx - ux * vz;
    if (Math.abs(ny) < 1e-9) push('degenerate', `triangle ${t / 3} has zero area`);
    else if (ny < 0) push('winding', `triangle ${t / 3} faces down`);
    for (const [i, j] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const k = key(i, j);
      edgeUse.set(k, (edgeUse.get(k) ?? 0) + 1);
    }
    // angles
    const pts = [a, b, c].map((i) => [P[i * 3]!, P[i * 3 + 2]!] as const);
    for (let k = 0; k < 3; k++) {
      const o = pts[k]!;
      const p = pts[(k + 1) % 3]!;
      const q = pts[(k + 2) % 3]!;
      const d1x = p[0] - o[0];
      const d1z = p[1] - o[1];
      const d2x = q[0] - o[0];
      const d2z = q[1] - o[1];
      const cos = (d1x * d2x + d1z * d2z) / (Math.hypot(d1x, d1z) * Math.hypot(d2x, d2z) || 1);
      minAngle = Math.min(minAngle, (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI);
    }
  }
  if (minAngle < MIN_ANGLE_DEG)
    push('quality', `minimum triangle angle ${minAngle.toFixed(1)}° < ${MIN_ANGLE_DEG}°`);

  for (let i = 0; i < n; i++) if (!used[i]) push('unreferenced', `vertex ${i}`);

  // Manifold edges and boundary loops
  const boundaryNext = new Map<number, number[]>();
  for (const [k, count] of edgeUse) {
    if (count > 2) push('non-manifold', `edge ${Math.floor(k / n)}-${k % n} used ${count}×`);
    if (count === 1) {
      const a = Math.floor(k / n);
      const b = k % n;
      boundaryNext.set(a, [...(boundaryNext.get(a) ?? []), b]);
      boundaryNext.set(b, [...(boundaryNext.get(b) ?? []), a]);
    }
  }
  let loops = 0;
  const seen = new Set<number>();
  for (const [start, nbrs] of boundaryNext) {
    if (nbrs.length !== 2)
      push('boundary-loop', `boundary vertex ${start} has ${nbrs.length} boundary edges`);
    if (seen.has(start)) continue;
    loops++;
    const stack = [start];
    while (stack.length) {
      const v = stack.pop()!;
      if (seen.has(v)) continue;
      seen.add(v);
      for (const w of boundaryNext.get(v) ?? []) if (!seen.has(w)) stack.push(w);
    }
  }
  if (loops !== 1) push('boundary-loop', `${loops} boundary loops (expected 1)`);
  if (seen.size !== g.boundary.length)
    push(
      'boundary-loop',
      `boundary has ${seen.size} vertices, generator reported ${g.boundary.length}`,
    );

  // Connectivity (union-find over triangles)
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  for (let t = 0; t < T.length; t += 3) {
    const r = find(T[t]!);
    parent[find(T[t + 1]!)] = r;
    parent[find(T[t + 2]!)] = r;
  }
  const roots = new Set<number>();
  for (let i = 0; i < n; i++) if (used[i]) roots.add(find(i));
  if (roots.size !== 1) push('disconnected', `${roots.size} connected components`);

  // Seam duplicates and rest overlap: spatial grid over xz.
  const cell = g.edgeLength;
  const grid = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const k = `${Math.floor(P[i * 3]! / cell)},${Math.floor(P[i * 3 + 2]! / cell)}`;
    grid.set(k, [...(grid.get(k) ?? []), i]);
  }
  const minSpacing = 0.3 * g.edgeLength;
  for (let i = 0; i < n; i++) {
    const cx = Math.floor(P[i * 3]! / cell);
    const cz = Math.floor(P[i * 3 + 2]! / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const j of grid.get(`${cx + dx},${cz + dz}`) ?? []) {
          if (j <= i) continue;
          const d = Math.hypot(
            P[i * 3]! - P[j * 3]!,
            P[i * 3 + 1]! - P[j * 3 + 1]!,
            P[i * 3 + 2]! - P[j * 3 + 2]!,
          );
          if (d < 1e-5) push('seam-duplicate', `vertices ${i} and ${j} coincide (unwelded seam)`);
          else if (d < minSpacing)
            push('rest-overlap', `vertices ${i} and ${j} only ${(d * 1000).toFixed(1)} mm apart`);
        }
  }

  return {
    valid: issues.length === 0,
    issues,
    stats: { vertices: n, triangles: T.length / 3, minAngleDeg: minAngle, boundaryLoops: loops },
  };
}
