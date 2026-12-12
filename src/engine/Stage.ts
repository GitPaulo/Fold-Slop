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
  private tween: { t: number; fromPos: THREE.Vector3; fromTarget: THREE.Vector3 } | null = null;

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
    sc.bottom = -0.7;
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
    top.receiveShadow = true;
    this.scene.add(top);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x8a6440, roughness: 0.7 });
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.72, 0.05), legMat);
        leg.position.set(sx * (w / 2 - 0.06), -0.4, sz * (d / 2 - 0.06));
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

  start() {
    this.prev = performance.now();
    this.renderer.setAnimationLoop((now: number) => this.frame(now));
  }

  stop() {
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
    this.updateCameraTween(dt);
    this.controls?.update();
    for (const cb of this.frameCallbacks) cb(dt, now);
    this.renderer.render(this.scene, this.camera);
  }

  async warmup() {
    await this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.render(this.scene, this.camera);
  }

  private resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    // Keep the whole table in view on narrow aspect ratios.
    this.camera.fov = w / h < 1.3 ? 50 : 38;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  get orbiting(): boolean {
    return this.controls !== null;
  }

  setOrbit(enabled: boolean) {
    if (enabled && !this.controls) {
      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.target.copy(HOME_TARGET);
      this.controls.enableDamping = !this.reducedMotion;
      this.controls.minDistance = 0.4;
      this.controls.maxDistance = 2.2;
      this.controls.maxPolarAngle = Math.PI * 0.47;
      this.controls.update();
    } else if (!enabled && this.controls) {
      this.controls.dispose();
      this.controls = null;
      if (this.reducedMotion) {
        this.camera.position.copy(HOME_POS);
        this.camera.lookAt(HOME_TARGET);
      } else {
        const dir = new THREE.Vector3();
        this.camera.getWorldDirection(dir);
        this.tween = {
          t: 0,
          fromPos: this.camera.position.clone(),
          fromTarget: this.camera.position.clone().add(dir.multiplyScalar(0.9)),
        };
      }
    }
  }

  private updateCameraTween(dt: number) {
    if (!this.tween) return;
    this.tween.t = Math.min(1, this.tween.t + dt / 0.6);
    const e = 1 - Math.pow(1 - this.tween.t, 3);
    this.camera.position.lerpVectors(this.tween.fromPos, HOME_POS, e);
    const target = new THREE.Vector3().lerpVectors(this.tween.fromTarget, HOME_TARGET, e);
    this.camera.lookAt(target);
    if (this.tween.t >= 1) this.tween = null;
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
