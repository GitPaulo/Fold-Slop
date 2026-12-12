/**
 * Flat SVG diagram of a fold sequence: the garment laid out, then each step's result.
 * Overlapping layers are drawn darker so the stacking reads at a glance.
 */
import { Group, Text } from '@mantine/core';
import { Fragment, useMemo } from 'react';
import type { LevelBundle } from '../../domain/bundle';

function shapePaths(positions: Float32Array, layers: Int32Array | null, tris: Uint32Array) {
  const byLayer = new Map<number, string[]>();
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t]!;
    const b = tris[t + 1]!;
    const c = tris[t + 2]!;
    const layer = layers ? Math.max(layers[a]!, layers[b]!, layers[c]!) : 0;
    const f = (v: number) => `${positions[v * 3]!.toFixed(4)} ${positions[v * 3 + 2]!.toFixed(4)}`;
    const list = byLayer.get(layer) ?? [];
    list.push(`M${f(a)}L${f(b)}L${f(c)}Z`);
    byLayer.set(layer, list);
  }
  return [...byLayer.entries()]
    .sort((x, y) => x[0] - y[0])
    .map(([layer, d]) => ({ layer, d: d.join('') }));
}

export function TargetPreview({ bundle, size = 92 }: { bundle: LevelBundle; size?: number }) {
  const target = bundle.targets[0]!;
  const frames = useMemo(() => {
    const g = bundle.geometry;
    const states = [
      { positions: g.positions, layers: null },
      ...target.partials.map((p) => ({ positions: p.positions, layers: p.layers })),
      { positions: target.positions, layers: target.layers },
    ];
    const b = g.bounds;
    const pad = 0.02;
    const viewBox = `${b.minX - pad} ${b.minZ - pad} ${b.maxX - b.minX + 2 * pad} ${b.maxZ - b.minZ + 2 * pad}`;
    return states.map((s) => ({ viewBox, paths: shapePaths(s.positions, s.layers, g.triangles) }));
  }, [bundle, target]);
  const colour = bundle.colour.base;
  const stroke = bundle.colour.trim;
  return (
    <Group
      gap={6}
      wrap="nowrap"
      align="center"
      role="img"
      aria-label={`Fold diagram: ${target.profileName}`}
    >
      {frames.map((f, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <Text c="dimmed" size="sm" aria-hidden>
              →
            </Text>
          )}
          <svg viewBox={f.viewBox} width={size} height={size} style={{ overflow: 'visible' }}>
            {f.paths.map((p) => (
              <path
                key={p.layer}
                d={p.d}
                fill={colour}
                fillOpacity={0.55 + 0.15 * p.layer}
                stroke={stroke}
                strokeOpacity={0.12}
                strokeWidth={0.0015}
              />
            ))}
          </svg>
        </Fragment>
      ))}
    </Group>
  );
}
