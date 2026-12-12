/** Practice guide on the drop zone. Overlapping sheets darken the translucent fill. */
import * as THREE from 'three/webgpu';
import type { LevelBundle } from '../domain/bundle';
import type { CompiledStep } from '../domain/folding/folds';
import { TABLE } from '../domain/table';
import type { Stage } from './Stage';

// Split the pattern at the exact crease before reflecting it. Reflecting only the simulation
// vertices leaves a sawtooth wherever the crease runs through the middle of triangles.
function foldSheets(sheets: THREE.Vector2[][], { a, b }: CompiledStep): THREE.Vector2[][] {
  const normal = new THREE.Vector2(a[1] - b[1], b[0] - a[0]).normalize();
  const offset = normal.dot(new THREE.Vector2(...a));
  return sheets.flatMap((sheet) => {
    const fixed: THREE.Vector2[] = [];
    const moving: THREE.Vector2[] = [];
    const distances = sheet.map((point) => {
      const d = normal.dot(point) - offset;
      return Math.abs(d) < 1e-10 ? 0 : d;
    });
    sheet.forEach((point, i) => {
      const next = (i + 1) % sheet.length;
      const d = distances[i]!;
      const end = distances[next]!;
      // A hem can run along the fold (e.g. below a sleeve). Keep a crease vertex only
      // on sheets that actually meet it, or the hem doubles back on the folded sleeve.
      if (d === 0) {
        const start = distances.at(i - 1)!;
        if (start < 0 || end < 0) fixed.push(point);
        if (start > 0 || end > 0) moving.push(point);
      } else if (d < 0) fixed.push(point);
      else moving.push(point.clone().addScaledVector(normal, -2 * d));
      if (d * end < 0) {
        const cut = point.clone().lerp(sheet[next]!, d / (d - end));
        fixed.push(cut);
        moving.push(cut);
      }
    });
    return [fixed, moving].filter((part) => Math.abs(THREE.ShapeUtils.area(part)) > 1e-12);
  });
}

export class GuideView {
  private readonly group = new THREE.Group();
  private readonly material = new THREE.MeshBasicMaterial({
    color: 0x2f7d5b,
    transparent: true,
    opacity: 0.13,
    depthWrite: false,
  });
  private readonly outlineMaterial = new THREE.LineBasicMaterial({
    color: 0x2f7d5b,
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
  });

  constructor(stage: Pick<Stage, 'scene'>) {
    this.group.visible = false;
    this.group.renderOrder = 1;
    this.group.rotation.x = -Math.PI / 2;
    stage.scene.add(this.group);
  }

  show(bundle: LevelBundle | null, visible: boolean) {
    this.clear();
    this.group.visible = false;
    if (!bundle || !visible) return;
    const target = bundle.targets[0];
    if (!target) return;
    const outline = bundle.manifest.outline.map(({ at }) => new THREE.Vector2(...at));
    const sheets = target.steps.reduce(foldSheets, [outline]);

    // Keep the guide aligned with the same vertex centroid used for scoring.
    const n = bundle.geometry.vertexCount;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < n; i++) {
      cx += target.positions[i * 3]!;
      cz += target.positions[i * 3 + 2]!;
    }
    this.group.position.set(TABLE.zone.x - cx / n, TABLE.topY + 0.0008, TABLE.zone.z - cz / n);

    // ShapeGeometry lies in XY. After rotating onto the table, local +Y points toward -Z.
    const edges: THREE.Vector2[] = [];
    const shapes = sheets.map((sheet) => {
      const points = sheet.map(({ x, y }) => new THREE.Vector2(x, -y));
      points.forEach((p, i) => edges.push(p, points[(i + 1) % points.length]!));
      return new THREE.Shape(points);
    });
    this.group.add(new THREE.Mesh(new THREE.ShapeGeometry(shapes), this.material));
    const lines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(edges),
      this.outlineMaterial,
    );
    lines.renderOrder = 1;
    this.group.add(lines);
    this.group.visible = true;
  }

  private clear() {
    for (const c of [...this.group.children]) {
      c.removeFromParent();
      (c as THREE.Mesh).geometry.dispose();
    }
  }

  dispose() {
    this.clear();
    this.group.removeFromParent();
    this.material.dispose();
    this.outlineMaterial.dispose();
  }
}
