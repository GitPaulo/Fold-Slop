/**
 * Fold-instruction diagram of a level: the garment laid flat, each intermediate state, and the
 * finished fold. Each step's fold line is drawn dashed on the state it applies to, and stacked
 * layers read darker so the result shows its thickness.
 */
import { Fragment, useMemo } from 'react';
import type { LevelBundle } from '../../domain/bundle';
import styles from './FoldDiagram.module.css';

interface Frame {
  readonly paths: readonly { layer: number; d: string }[];
  readonly line: readonly [number, number, number, number] | null;
}

function layerPaths(positions: Float32Array, layers: Int32Array | null, tris: Uint32Array) {
  const byLayer = new Map<number, string[]>();
  const f = (v: number) => `${positions[v * 3]!.toFixed(4)} ${positions[v * 3 + 2]!.toFixed(4)}`;
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t]!;
    const b = tris[t + 1]!;
    const c = tris[t + 2]!;
    const layer = layers ? Math.max(layers[a]!, layers[b]!, layers[c]!) : 0;
    const list = byLayer.get(layer) ?? [];
    list.push(`M${f(a)}L${f(b)}L${f(c)}Z`);
    byLayer.set(layer, list);
  }
  return [...byLayer.entries()]
    .sort((x, y) => x[0] - y[0])
    .map(([layer, d]) => ({ layer, d: d.join('') }));
}

/** Deeper layers read darker: mix the trim colour in, 18% per layer, up to 60%. */
const shade = (base: string, trim: string, layer: number) =>
  `color-mix(in srgb, ${trim} ${Math.min(60, layer * 18)}%, ${base})`;

export function FoldDiagram({
  bundle,
  size = 64,
  frames = 'all',
  label,
}: {
  bundle: LevelBundle;
  size?: number;
  /** 'ends' shows only flat and finished; 'all' adds every intermediate step. */
  frames?: 'all' | 'ends';
  label?: string;
}) {
  const target = bundle.targets[0];
  const view = useMemo(() => {
    if (!target) return null;
    const g = bundle.geometry;
    const states: { positions: Float32Array; layers: Int32Array | null }[] = [
      { positions: g.positions, layers: null },
      // Local layers count the sheets actually stacked at a spot, so shading shows real thickness.
      ...target.partials.map((p) => ({ positions: p.positions, layers: p.localLayers })),
      { positions: target.positions, layers: target.localLayers },
    ];
    const list: Frame[] = states.map((s, i) => {
      const step = target.steps[i];
      return {
        paths: layerPaths(s.positions, s.layers, g.triangles),
        line: step ? [step.a[0], step.a[1], step.b[0], step.b[1]] : null,
      };
    });
    const b = g.bounds;
    const pad = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.06;
    const viewBox = `${b.minX - pad} ${b.minZ - pad} ${b.maxX - b.minX + 2 * pad} ${b.maxZ - b.minZ + 2 * pad}`;
    const stroke = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.022;
    return { list, viewBox, stroke };
  }, [bundle, target]);

  if (!view || !target) return null;
  const shown = frames === 'ends' ? [view.list[0]!, view.list.at(-1)!] : view.list;
  const { base, trim } = bundle.colour;

  return (
    <div
      className={styles.diagram}
      role="img"
      aria-label={label ?? `How to fold: ${target.steps.map((s) => s.label).join(', then ')}`}
    >
      {shown.map((frame, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <svg className={styles.arrow} width="18" height="12" viewBox="0 0 18 12" aria-hidden>
              <path d="M1 6h15M11 1.5 16 6l-5 4.5" />
            </svg>
          )}
          <svg
            viewBox={view.viewBox}
            width={size}
            height={size}
            className={styles.frame}
            // A trim-coloured edge around the whole shape, so pale cloth reads on white.
            style={{ filter: `drop-shadow(0 0 0.75px ${trim})` }}
            aria-hidden
          >
            {frame.paths.map((p) => (
              <path
                key={p.layer}
                d={p.d}
                // Opaque shades (not opacity) so triangle seams never show. The same-colour
                // hairline stroke closes the anti-aliasing gaps between triangles.
                style={{ fill: shade(base, trim, p.layer), stroke: shade(base, trim, p.layer) }}
                strokeWidth={view.stroke * 0.25}
                strokeLinejoin="round"
              />
            ))}
            {frames === 'all' && frame.line && (
              <line
                x1={frame.line[0]}
                y1={frame.line[1]}
                x2={frame.line[2]}
                y2={frame.line[3]}
                stroke="var(--fs-accent)"
                strokeWidth={view.stroke}
                strokeDasharray={`${view.stroke * 2} ${view.stroke * 1.6}`}
                strokeLinecap="round"
              />
            )}
          </svg>
        </Fragment>
      ))}
    </div>
  );
}
