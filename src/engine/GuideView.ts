/**
 * Practice-mode guide: a faint ghost of the target fold drawn flat on the drop zone, plus the
 * fold line of the current step. Overlapping layers read darker, which shows the layer stack.
 */
import * as THREE from 'three/webgpu';
import type { LevelBundle } from '../domain/bundle';
import { TABLE } from '../domain/table';
import type { Stage } from './Stage';

export class GuideView {
  private readonly group = new THREE.Group();
  private readonly material = new THREE.MeshBasicMaterial({
    color: 0x2f7d5b,
    transparent: true,
    opacity: 0.13,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private readonly outlineMaterial = new THREE.LineBasicMaterial({
    color: 0x2f7d5b,
    transparent: true,
    opacity: 0.55,
  });

  constructor(stage: Stage) {
    this.group.visible = false;
    this.group.renderOrder = 1;
    stage.scene.add(this.group);
  }

  show(bundle: LevelBundle | null, visible: boolean) {
    this.clear();
    if (!bundle || !visible) {
      this.group.visible = false;
      return;
    }
    const target = bundle.targets[0];
    if (!target) return;
    const { geometry } = bundle;
    const n = geometry.vertexCount;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < n; i++) {
      cx += target.positions[i * 3]!;
      cz += target.positions[i * 3 + 2]!;
    }
    cx /= n;
    cz /= n;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = target.positions[i * 3]! - cx + TABLE.zone.x;
      pos[i * 3 + 1] = TABLE.topY + 0.0008 + target.localLayers[i]! * 0.0001;
      pos[i * 3 + 2] = target.positions[i * 3 + 2]! - cz + TABLE.zone.z;
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.setIndex(new THREE.BufferAttribute(geometry.triangles, 1));
    this.group.add(new THREE.Mesh(geom, this.material));
    // Folded boundary as an outline: the garment edge after folding.
    const pts: THREE.Vector3[] = [];
    for (const v of geometry.boundary)
      pts.push(new THREE.Vector3(pos[v * 3]!, TABLE.topY + 0.0012, pos[v * 3 + 2]!));
    if (pts[0]) pts.push(pts[0].clone());
    this.group.add(
      new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), this.outlineMaterial),
    );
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
