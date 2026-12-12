import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { ContentCatalog } from '../content/catalog';
import { GuideView } from './GuideView';

const catalog = ContentCatalog.load();

function renderGuide(id: string) {
  const scene = new THREE.Scene();
  const guide = new GuideView({ scene });
  const bundle = catalog.bundle(id);
  guide.show(bundle, true);
  const mesh = scene.getObjectByProperty('isMesh', true) as THREE.Mesh;
  const lines = scene.getObjectByProperty('isLineSegments', true) as THREE.LineSegments;
  return { guide, bundle, fill: mesh.geometry, edges: lines.geometry };
}

describe('practice guide', () => {
  it.each(['first-fold', 'pocket-square'])('closes all four sides of %s', (id) => {
    const { guide, edges } = renderGuide(id);
    const points = edges.getAttribute('position');
    // Compare undirected edges in millimetres. Stacked layers share the same four edges.
    const corner = (i: number) =>
      `${Math.round(points.getX(i) * 1000)},${Math.round(points.getY(i) * 1000)}`;
    const sides = new Set<string>();
    for (let i = 0; i < points.count; i += 2) {
      sides.add([corner(i), corner(i + 1)].sort().join(' '));
    }
    const bottom = id === 'first-fold' ? -160 : 0;
    expect(sides).toEqual(
      new Set([
        `-160,${bottom} -160,160`,
        `-160,${bottom} 0,${bottom}`,
        '-160,160 0,160',
        `0,${bottom} 0,160`,
      ]),
    );
    guide.dispose();
  });

  it.each(catalog.levels())('preserves the full cloth area across layers of $id', ({ id }) => {
    const { guide, bundle, fill } = renderGuide(id);
    const vertices = fill.getAttribute('position');
    const index = fill.getIndex()!;
    const triangle = new THREE.Triangle();
    let area = 0;
    for (let i = 0; i < index.count; i += 3) {
      triangle.a.fromBufferAttribute(vertices, index.getX(i));
      triangle.b.fromBufferAttribute(vertices, index.getX(i + 1));
      triangle.c.fromBufferAttribute(vertices, index.getX(i + 2));
      area += triangle.getArea();
    }
    expect(area).toBeCloseTo(bundle.geometry.area, 6);
    guide.dispose();
  });
});
