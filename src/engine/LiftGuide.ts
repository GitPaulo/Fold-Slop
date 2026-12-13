/**
 * The lift guide: a vertical bar from the held point down to whatever lies under it, so the player
 * can read how high the cloth is carried and where it will come down.
 *
 * WebGPU draws `THREE.Line` one pixel wide whatever the line width, and a depth-tested line from
 * the hand down to the table vanishes inside the held cloth and the stack below it. So the guide is
 * made of meshes sized in screen pixels (it reads the same zoomed in or out), drawn over the cloth,
 * with a light halo under a dark core so it stands out on light and dark fabric alike. Ticks every
 * 2 cm (longer every 10 cm) give the height; a knob marks the pinch and a ring marks the landing.
 */
import * as THREE from 'three/webgpu';

/** Screen sizes in CSS pixels. */
const PX = { core: 1.4, halo: 3.2, knob: 4.5, knobHalo: 6.5, foot: 7, footWidth: 1.6, tick: 5 };
const TICK_STEP = 0.02;
const MAX_TICKS = 20;
const INK = 0x1b2a4a;
const ACCENT = 0xe0562b;
const HALO = 0xfaf6ee;

function overlay(color: number, opacity: number, order: number) {
  const m = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthTest: false,
    depthWrite: false,
  });
  return { m, order };
}

export class LiftGuide {
  readonly group = new THREE.Group();
  private readonly halo: THREE.Mesh;
  private readonly core: THREE.Mesh;
  private readonly ticks: THREE.InstancedMesh;
  private readonly tickHalo: THREE.InstancedMesh;
  private readonly knob: THREE.Mesh;
  private readonly knobHalo: THREE.Mesh;
  private readonly foot: THREE.Mesh;
  private readonly footHalo: THREE.Mesh;
  private readonly parts: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();

  constructor() {
    // A unit bar standing on its base: scale y to the height.
    const bar = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true).translate(0, 0.5, 0);
    const box = new THREE.BoxGeometry(1, 1, 1);
    const ball = new THREE.SphereGeometry(1, 16, 12);
    const ring = new THREE.RingGeometry(0.72, 1, 40).rotateX(-Math.PI / 2);
    const make = (g: THREE.BufferGeometry, o: ReturnType<typeof overlay>) => {
      const mesh = new THREE.Mesh(g, o.m);
      mesh.renderOrder = o.order;
      mesh.frustumCulled = false;
      this.parts.push({ geometry: g, material: o.m });
      this.group.add(mesh);
      return mesh;
    };
    const makeInstanced = (g: THREE.BufferGeometry, o: ReturnType<typeof overlay>) => {
      const mesh = new THREE.InstancedMesh(g, o.m, MAX_TICKS);
      mesh.renderOrder = o.order;
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.parts.push({ geometry: g, material: o.m });
      this.group.add(mesh);
      return mesh;
    };
    this.footHalo = make(ring.clone(), overlay(HALO, 0.75, 10));
    this.foot = make(ring, overlay(INK, 0.9, 11));
    this.halo = make(bar, overlay(HALO, 0.8, 12));
    this.tickHalo = makeInstanced(box.clone(), overlay(HALO, 0.8, 12));
    this.core = make(bar.clone(), overlay(INK, 0.95, 13));
    this.ticks = makeInstanced(box, overlay(INK, 0.95, 13));
    this.knobHalo = make(ball.clone(), overlay(HALO, 0.9, 14));
    this.knob = make(ball, overlay(ACCENT, 1, 15));
    this.group.visible = false;
  }

  /**
   * Show the guide from the held point `hand` down to height `footY`, or hide it (null). Sizes
   * follow the camera so the guide keeps its width on screen.
   */
  update(
    hand: THREE.Vector3 | null,
    footY: number,
    camera: THREE.PerspectiveCamera,
    viewH: number,
  ) {
    this.group.visible = !!hand;
    if (!hand) return;
    const height = Math.max(0, hand.y - footY);
    // World size of one CSS pixel at a given distance from the camera.
    const k = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(1, viewH);
    const px = (at: THREE.Vector3) => k * at.distanceTo(camera.position);
    const mid = this.p.set(hand.x, footY + height / 2, hand.z);
    const unit = px(mid);

    for (const [mesh, w] of [
      [this.halo, PX.halo],
      [this.core, PX.core],
    ] as const) {
      mesh.position.set(hand.x, footY, hand.z);
      mesh.scale.set(w * unit, Math.max(height, 1e-5), w * unit);
    }

    const handPx = px(hand);
    this.knob.position.copy(hand);
    this.knob.scale.setScalar(PX.knob * handPx);
    this.knobHalo.position.copy(hand);
    this.knobHalo.scale.setScalar(PX.knobHalo * handPx);

    const foot = this.p.set(hand.x, footY + 0.0005, hand.z);
    const footPx = px(foot);
    this.foot.position.copy(foot);
    this.foot.scale.setScalar(PX.foot * footPx);
    this.footHalo.position.copy(foot);
    this.footHalo.scale.setScalar((PX.foot + PX.footWidth) * footPx);

    // Ticks face the camera across the bar: rotate them about the vertical toward the viewer.
    const yaw = Math.atan2(camera.position.x - hand.x, camera.position.z - hand.z);
    this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
    let n = 0;
    for (let h = TICK_STEP; h < height - 0.004 && n < MAX_TICKS; h += TICK_STEP, n++) {
      const major = Math.round(h / TICK_STEP) % 5 === 0;
      const len = (major ? 2 : 1) * PX.tick * unit;
      this.p.set(hand.x, footY + h, hand.z);
      this.s.set(len * 2, PX.core * unit, PX.core * unit);
      this.ticks.setMatrixAt(n, this.m.compose(this.p, this.q, this.s));
      this.s.set(len * 2 + 2 * unit, PX.halo * unit, PX.halo * unit);
      this.tickHalo.setMatrixAt(n, this.m.compose(this.p, this.q, this.s));
    }
    this.ticks.count = n;
    this.tickHalo.count = n;
    this.ticks.instanceMatrix.needsUpdate = true;
    this.tickHalo.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    for (const p of this.parts) {
      p.geometry.dispose();
      p.material.dispose();
    }
  }
}
