/**
 * The folding station: WebGPU renderer, camera rig, warm lighting, HDR-ish room environment,
 * the wooden table and the drop-zone mat. Owns the frame loop and dispatches frame callbacks.
 */
import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TABLE } from '../domain/table';
import { woodTexture } from './textures';

export type FrameCallback = (dt: number, now: number) => void;

const HOME_POS = new THREE.Vector3(0, 0.98, 0.86);
const HOME_TARGET = new THREE.Vector3(0, 0, 0.04);
// The home shot is offset for composition. Orbit about the actual centre of the table.
const ORBIT_TARGET = new THREE.Vector3(TABLE.zone.x, TABLE.topY, TABLE.zone.z);
const TWEEN_S = 0.6;
/** Below this aspect ratio (portrait phones) the camera looks down more steeply from further back. */
const PORTRAIT_ASPECT = 0.85;
const PORTRAIT = {
  fov: 52,
  /** Elevation of the view above the table (radians). */
  elevation: THREE.MathUtils.degToRad(64),
  /** Half-width (m) of the table kept in view: the folding area plus room to carry. */
  homeHalfWidth: 0.4,
  resultsHalfWidth: 0.27,
} as const;

/**
 * Where the camera looks. `home` frames the whole table for folding. `results` eases in on the
 * finished fold and keeps it left of centre, so the results label on the right never covers it.
 */
export type CameraShot =
  | {
      readonly kind: 'home';
      /** Half the width (m) a portrait screen must show: the garment plus room to carry. */
      readonly halfWidth?: number | undefined;
    }
  | { readonly kind: 'results'; readonly x: number; readonly z: number };

interface Tween {
  t: number;
  readonly fromOrbit: THREE.Spherical;
  readonly fromTarget: THREE.Vector3;
  readonly toOrbit: THREE.Spherical;
  readonly toTarget: THREE.Vector3;
}

export class Stage {
  readonly renderer: THREE.WebGPURenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(38, 1, 0.01, 30);
  private controls: OrbitControls | null = null;
  private readonly frameCallbacks = new Set<FrameCallback>();
  private readonly resizeObserver: ResizeObserver;
  private prev = 0;
  private readonly zoneMat: THREE.MeshStandardMaterial;
  readonly frameTimes: number[] = [];
  reducedMotion = false;
  private tween: Tween | null = null;
  private loopOn = false;
  private dirty = true;
  /** Stopped after running (paused), as opposed to not started yet (renderer may not be ready). */
  private halted = false;
  /** The point the camera currently looks at (tracked so shots can tween from it). */
  private readonly lookTarget = HOME_TARGET.clone();
  private shot: CameraShot = { kind: 'home' };

  private constructor(readonly container: HTMLElement) {
    this.renderer = new THREE.WebGPURenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.domElement.classList.add('stage-canvas');
    this.renderer.domElement.setAttribute('aria-label', 'Folding table (3D view)');
    this.renderer.domElement.tabIndex = 0;
    container.appendChild(this.renderer.domElement);

    this.camera.position.copy(HOME_POS);
    this.camera.lookAt(HOME_TARGET);
    this.scene.background = new THREE.Color(0xe8dfd2);
    this.scene.fog = new THREE.Fog(0xe8dfd2, 3, 8);

    // Lighting: warm key with soft shadows, cool-ish fill, hemisphere bounce.
    this.scene.add(new THREE.HemisphereLight(0xfff3e2, 0x7d6a55, 0.55));
    const key = new THREE.DirectionalLight(0xffe8cc, 2.4);
    key.position.set(0.7, 1.8, 0.9);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const sc = key.shadow.camera;
    sc.left = -0.9;
    sc.right = 0.9;
    sc.top = 0.7;
    // Include the feet as well as the tabletop in the light's view.
    sc.bottom = -1.1;
    sc.near = 0.5;
    sc.far = 4;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.002;
    key.shadow.radius = 4;
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.5);
    fill.position.set(-1.2, 1.0, -0.4);
    this.scene.add(fill);

    // Table: top surface at y = 0.
    const w = TABLE.maxX - TABLE.minX;
    const d = TABLE.maxZ - TABLE.minZ;
    const wood = woodTexture();
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.04, d),
      new THREE.MeshStandardMaterial({ map: wood, roughness: 0.62, metalness: 0 }),
    );
    top.position.y = -0.02;
    top.castShadow = true;
    top.receiveShadow = true;
    this.scene.add(top);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x8a6440, roughness: 0.7 });
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.72, 0.05), legMat);
        leg.position.set(sx * (w / 2 - 0.06), -0.4, sz * (d / 2 - 0.06));
        leg.castShadow = true;
        leg.receiveShadow = true;
        this.scene.add(leg);
      }
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
      new THREE.MeshStandardMaterial({ color: 0xcdbfa9, roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.76;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Drop zone: a soft linen mat ring marking where finished folds go.
    this.zoneMat = new THREE.MeshStandardMaterial({
      color: 0xf3ecdf,
      roughness: 0.95,
      transparent: true,
      opacity: 0.55,
    });
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(TABLE.zone.radius - 0.006, TABLE.zone.radius, 96),
      this.zoneMat,
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(TABLE.zone.x, 0.0006, TABLE.zone.z);
    ring.receiveShadow = true;
    this.scene.add(ring);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
  }

  static async create(container: HTMLElement): Promise<Stage> {
    const stage = new Stage(container);
    await stage.renderer.init();
    try {
      const pmrem = new THREE.PMREMGenerator(stage.renderer);
      stage.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      stage.scene.environmentIntensity = 0.45;
    } catch (e) {
      console.warn('Environment map unavailable; using lights only.', e);
    }
    stage.resize();
    return stage;
  }

  get device(): GPUDevice | undefined {
    const backend = (this.renderer as unknown as { backend?: { device?: GPUDevice } }).backend;
    return backend?.device;
  }

  onFrame(cb: FrameCallback): () => void {
    this.frameCallbacks.add(cb);
    return () => this.frameCallbacks.delete(cb);
  }

  /** True while the frame loop (simulation and rendering) runs. */
  get running(): boolean {
    return this.loopOn;
  }

  /** Keep ticking input and the solver even when the canvas can retain its last frame. */
  requestRender() {
    this.dirty = true;
  }

  get needsRender(): boolean {
    return this.dirty;
  }

  start() {
    if (this.loopOn) return;
    this.loopOn = true;
    this.requestRender();
    this.halted = false;
    this.prev = performance.now();
    this.renderer.setAnimationLoop((now: number) => this.frame(now));
  }

  /** Stop simulating and rendering; the last frame stays on screen. */
  stop() {
    if (this.loopOn) this.halted = true;
    this.loopOn = false;
    this.renderer.setAnimationLoop(null);
  }

  private frame(now: number) {
    // rAF timestamps can predate the performance.now() taken in start().
    const raw = Math.max(0, now - this.prev);
    this.prev = now;
    this.frameTimes.push(raw);
    if (this.frameTimes.length > 600) this.frameTimes.shift();
    // Bounded catch-up after tab suspension or a long stall.
    const dt = Math.min(0.05, raw / 1000);
    if (this.tween || this.controls) this.requestRender();
    this.updateCameraTween(dt);
    this.controls?.update();
    for (const cb of this.frameCallbacks) cb(dt, now);
    if (!this.dirty) return;
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
  }

  async warmup() {
    await this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.render(this.scene, this.camera);
  }

  private resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const wasPortrait = this.portrait;
    this.camera.aspect = w / h;
    // Keep the whole table in view on narrow aspect ratios.
    this.camera.fov = this.portrait ? PORTRAIT.fov : w / h < 1.3 ? 50 : 38;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.requestRender();
    // Turning a phone changes the framing: jump straight to the shot for the new shape.
    if (wasPortrait !== this.portrait && !this.controls) {
      const { pos, target } = this.placeShot(this.shot);
      this.tween = null;
      this.camera.position.copy(pos);
      this.lookTarget.copy(target);
      this.camera.lookAt(target);
    }
    // Resizing clears the canvas: redraw the still frame while stopped.
    if (this.halted) this.renderer.render(this.scene, this.camera);
  }

  /** A tall, narrow screen (a phone held upright). */
  get portrait(): boolean {
    return this.camera.aspect < PORTRAIT_ASPECT;
  }

  /**
   * Where the camera sits for a shot. Landscape uses the authored positions. Portrait looks
   * down more steeply and backs off until the folding area fills the width, so the cloth stays
   * large and the HUD above and below it has room. Results put the cloth in the upper half,
   * clear of the results sheet that rises from the bottom.
   */
  private placeShot(shot: CameraShot): { pos: THREE.Vector3; target: THREE.Vector3 } {
    if (!this.portrait) {
      if (shot.kind === 'home') return { pos: HOME_POS.clone(), target: HOME_TARGET.clone() };
      // Aim to the right of the cloth so it sits in the left part of the screen, and come closer.
      const target = new THREE.Vector3(shot.x + 0.17, 0, shot.z + 0.02);
      return { pos: new THREE.Vector3(target.x, 0.64, target.z + 0.56), target };
    }
    const halfWidth =
      shot.kind === 'home' ? (shot.halfWidth ?? PORTRAIT.homeHalfWidth) : PORTRAIT.resultsHalfWidth;
    // Look a little in front of the cloth so it sits above centre, clear of the bottom bar.
    const target =
      shot.kind === 'home'
        ? new THREE.Vector3(TABLE.zone.x, 0, TABLE.zone.z + halfWidth * 0.6)
        : new THREE.Vector3(shot.x, 0, shot.z + 0.36);
    const halfH = THREE.MathUtils.degToRad(PORTRAIT.fov / 2);
    const distance = halfWidth / (Math.tan(halfH) * this.camera.aspect);
    const pos = target
      .clone()
      .add(
        new THREE.Vector3(
          0,
          Math.sin(PORTRAIT.elevation) * distance,
          Math.cos(PORTRAIT.elevation) * distance,
        ),
      );
    return { pos, target };
  }

  get orbiting(): boolean {
    return this.controls !== null;
  }

  setOrbit(enabled: boolean) {
    if (enabled && !this.controls) {
      // Re-entering during the return animation hands the camera back to the player immediately.
      this.tween = null;
      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.target.copy(ORBIT_TARGET);
      this.controls.enablePan = false;
      this.controls.enableDamping = !this.reducedMotion;
      this.controls.minDistance = 0.4;
      // Portrait framing starts further back than the landscape one.
      this.controls.maxDistance = Math.max(
        2.2,
        this.camera.position.distanceTo(ORBIT_TARGET) + 0.2,
      );
      this.controls.maxPolarAngle = Math.PI * 0.47;
      this.controls.update();
    } else if (!enabled && this.controls) {
      this.lookTarget.copy(this.controls.target);
      this.controls.dispose();
      this.controls = null;
      this.shot = { kind: 'home' };
      const { pos, target } = this.placeShot(this.shot);
      this.moveTo(pos, target);
    }
  }

  /** Ease the camera to a shot. Ignored while orbiting (the player is looking around). */
  setShot(shot: CameraShot) {
    if (this.controls) return;
    if (sameShot(shot, this.shot)) return;
    this.shot = shot;
    const { pos, target } = this.placeShot(shot);
    this.moveTo(pos, target);
  }

  private moveTo(pos: THREE.Vector3, target: THREE.Vector3) {
    this.requestRender();
    if (this.reducedMotion) {
      this.tween = null;
      this.camera.position.copy(pos);
      this.lookTarget.copy(target);
      this.camera.lookAt(target);
      return;
    }
    // Return around the pivot. A straight line from behind the table crosses the vertical
    // axis, flipping the view as the camera passes directly overhead.
    this.tween = {
      t: 0,
      fromOrbit: new THREE.Spherical().setFromVector3(
        this.camera.position.clone().sub(this.lookTarget),
      ),
      fromTarget: this.lookTarget.clone(),
      toOrbit: new THREE.Spherical().setFromVector3(pos.clone().sub(target)),
      toTarget: target.clone(),
    };
  }

  private updateCameraTween(dt: number) {
    const tw = this.tween;
    if (!tw) return;
    tw.t = Math.min(1, tw.t + dt / TWEEN_S);
    const e = 1 - Math.pow(1 - tw.t, 3);
    const { fromOrbit: from, toOrbit: to } = tw;
    this.lookTarget.lerpVectors(tw.fromTarget, tw.toTarget, e);
    this.camera.position
      .setFromSphericalCoords(
        THREE.MathUtils.lerp(from.radius, to.radius, e),
        THREE.MathUtils.lerp(from.phi, to.phi, e),
        THREE.MathUtils.lerp(from.theta, to.theta, e),
      )
      .add(this.lookTarget);
    this.camera.lookAt(this.lookTarget);
    if (tw.t >= 1) this.tween = null;
  }

  frameStats() {
    const s = [...this.frameTimes].sort((a, b) => a - b);
    const p = (q: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : 0);
    return { p50: p(0.5), p95: p(0.95), p99: p(0.99), frames: s.length };
  }

  dispose() {
    this.stop();
    this.resizeObserver.disconnect();
    this.controls?.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

function sameShot(a: CameraShot, b: CameraShot): boolean {
  if (a.kind === 'home' && b.kind === 'home') return a.halfWidth === b.halfWidth;
  return (
    a.kind === 'results' &&
    b.kind === 'results' &&
    Math.abs(a.x - b.x) < 1e-3 &&
    Math.abs(a.z - b.z) < 1e-3
  );
}
