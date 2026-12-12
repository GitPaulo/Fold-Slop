/**
 * ClothRuntime adapter over nedo-web-sim + Three.js.
 *
 * - One World on the renderer's shared GPUDevice; one active cloth body at a time.
 * - Handles (hand + pins) are force-capped patch grabs whose targets move toward the requested
 *   position at a bounded speed measured in *simulation* time, so a solver that falls behind
 *   real time never sees teleporting targets (docs/spike-m0.md, finding 4).
 * - A non-blocking readback stream keeps a CPU proxy of current positions for picking and undo.
 * - Async readbacks carry a generation id; stale results are discarded by the session.
 */
import * as THREE from 'three/webgpu';
import { createWorld } from 'nedo-web-sim';
import type { BodyReadbackStream, ClothBody, GrabHandle, World, WorldOptions } from 'nedo-web-sim';
import {
  createThreeBinding,
  createThreeSyncGroup,
  getWebGPUDevice,
  type ThreeBinding,
  type ThreeSyncGroup,
} from 'nedo-web-sim/three';
import type {
  ClothRuntime,
  HandleId,
  MotionStats,
  RuntimeFault,
  Settings,
  Vec3,
} from '../application/ports';
import type { LevelBundle } from '../domain/bundle';
import type { SpawnTransform } from '../domain/progression/levels';
import type { ClothSnapshot } from '../domain/scoring/evaluate';
import { TABLE, clampToReach } from '../domain/table';
import type { Stage } from './Stage';
import { garmentAlbedo, weaveNormal } from './textures';

const SPAWN_HEIGHT = 0.004;
/** Max handle target speed in m/s of simulated time, high above the table / skimming it. */
const HANDLE_SPEED = 1.1;
const HANDLE_SPEED_LOW = 0.45;
/** Below this height above the table the hand drags cloth across other layers. */
const LOW_HANDLE_Y = 0.035;
const PIN_HEIGHT = 0.003;
/** Pins hold the cloth where it lies, up to this high above the table (a folded stack). */
const PIN_MAX_HEIGHT = 0.03;

interface Handle {
  grab: GrabHandle;
  vertex: number;
  current: THREE.Vector3;
  desired: THREE.Vector3;
}

export type SolverQuality = Settings['quality'];

function worldOptions(device: GPUDevice, q: SolverQuality): WorldOptions {
  return {
    device,
    fixedDt: q === 'performance' ? 1 / 180 : 1 / 240,
    maxSubsteps: q === 'performance' ? 3 : 4,
    solverIterations: q === 'performance' ? 4 : 5,
    precision: 'auto',
    contact: {
      refreshMode: q === 'quality' ? 'dat-exact' : 'substep',
      queryRadius: 0.016,
      restExclusionRadius: 0.02,
    },
    // Cloth left alone goes to sleep (frozen) instead of buzzing where layers rest on layers.
    // The solver wakes it on grab, release and reset; `frame` wakes it while a hand moves.
    // Simulated time keeps counting while asleep, so settling and the slow-GPU check still work.
    sleeping: { enabled: true, speedThreshold: 0.02, quietTime: 0.6 },
    preloadPipelines: ['cloth', 'selfContact', 'skinning'],
  };
}

export class NedoClothRuntime implements ClothRuntime {
  generation = 0;
  private world: World | null = null;
  private worldQuality: SolverQuality | null = null;
  private body: ClothBody | null = null;
  private binding: ThreeBinding | null = null;
  private sync: ThreeSyncGroup | null = null;
  private stream: BodyReadbackStream | null = null;
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.MeshStandardMaterial;
  private proxyPositions = new Float32Array(0);
  private readonly proxyGeometry = new THREE.BufferGeometry();
  private readonly proxy: THREE.Mesh;
  private proxySeq = 0;
  private proxyBoundsSeq = -1;
  private spawnPositions = new Float32Array(0);
  private bundle: LevelBundle | null = null;
  private readonly handles = new Map<HandleId, Handle>();
  private readonly faultListeners = new Set<(f: RuntimeFault) => void>();
  private readonly raycaster = new THREE.Raycaster();
  private quality: SolverQuality = 'balanced';
  private readonly offFrame: () => void;
  private nanReported = false;
  /** Simulated seconds advanced (for diagnostics and tests). */
  simTime = 0;

  constructor(private readonly stage: Stage) {
    this.material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.9 });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    stage.scene.add(this.mesh);
    this.proxy = new THREE.Mesh(
      this.proxyGeometry,
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    this.offFrame = stage.onFrame((dt) => this.frame(dt));
    const device = getWebGPUDevice(stage.renderer);
    void device?.lost.then((info) => {
      if (info.reason !== 'destroyed')
        this.emit({
          kind: 'device-lost',
          message: `The GPU device was lost (${info.message || info.reason}).`,
        });
    });
  }

  setQuality(q: SolverQuality) {
    this.quality = q;
  }

  onFault(listener: (f: RuntimeFault) => void): () => void {
    this.faultListeners.add(listener);
    return () => this.faultListeners.delete(listener);
  }

  private emit(f: RuntimeFault) {
    for (const l of this.faultListeners) l(f);
  }

  private async ensureWorld(): Promise<World> {
    if (this.world && this.worldQuality === this.quality) return this.world;
    this.disposeBody();
    this.world?.dispose();
    const device = getWebGPUDevice(this.stage.renderer);
    if (!device) throw new Error('WebGPU device unavailable');
    const world = await createWorld(worldOptions(device, this.quality));
    world.on('nanDetected', () => {
      if (this.nanReported) return;
      this.nanReported = true;
      this.emit({ kind: 'nan', message: 'Simulation produced NaN' });
    });
    world.on('deviceLost', (e) => this.emit({ kind: 'device-lost', message: e.message }));
    world.on('contactOverflow', (e) => console.warn('Contact buffers grew', e));
    const w = TABLE.maxX - TABLE.minX;
    const d = TABLE.maxZ - TABLE.minZ;
    world.addCollider({
      type: 'box',
      center: [(TABLE.minX + TABLE.maxX) / 2, TABLE.topY - 0.02, (TABLE.minZ + TABLE.maxZ) / 2],
      halfExtents: [w / 2, 0.02, d / 2],
      // Cloth–table friction is min(fabric, table): this caps every fabric. 0.6 left cloth
      // stretching under the hand instead of sliding; layers keep their own clothFriction.
      friction: 0.35,
      label: 'table',
    });
    world.addCollider({
      type: 'plane',
      normal: [0, 1, 0],
      offset: -0.75,
      friction: 0.8,
      label: 'floor',
    });
    this.world = world;
    this.worldQuality = this.quality;
    return world;
  }

  private disposeBody() {
    this.releaseAll();
    this.stream?.dispose();
    this.stream = null;
    this.sync?.dispose();
    this.sync = null;
    this.binding?.dispose();
    this.binding = null;
    if (this.body && this.world) this.world.removeBody(this.body);
    this.body = null;
  }

  async load(bundle: LevelBundle, spawn: SpawnTransform): Promise<void> {
    const world = await this.ensureWorld();
    this.disposeBody();
    this.bundle = bundle;
    const { geometry, fabric, manifest, colour } = bundle;

    // Spawn pose: rest sheet rotated/offset on the table, just above the surface.
    const yaw = (spawn.yawDeg * Math.PI) / 180;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const n = geometry.vertexCount;
    const spawnPos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = geometry.positions[i * 3]!;
      const z = geometry.positions[i * 3 + 2]!;
      spawnPos[i * 3] = c * x - s * z + TABLE.zone.x + spawn.x;
      spawnPos[i * 3 + 1] = TABLE.topY + SPAWN_HEIGHT;
      spawnPos[i * 3 + 2] = s * x + c * z + TABLE.zone.z + spawn.z;
    }
    this.spawnPositions = spawnPos;

    const body = world.addCloth({
      positions: geometry.positions,
      initialPositions: spawnPos,
      triangles: geometry.triangles,
      label: manifest.id,
      material: {
        density: fabric.density,
        triKe: fabric.triKe,
        triKa: fabric.triKa,
        edgeKe: fabric.edgeKe,
        friction: fabric.friction,
        clothFriction: fabric.clothFriction,
        dampingRate: fabric.dampingRate,
        strainDamping: fabric.strainDamping,
      },
    });
    this.body = body;

    // Visual mesh shares topology with the simulation mesh (no seams in flat patterns).
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(spawnPos), 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(geometry.uvs, 2));
    geom.setIndex(new THREE.BufferAttribute(geometry.triangles, 1));
    geom.computeVertexNormals();
    this.mesh.geometry.dispose();
    this.mesh.geometry = geom;
    this.material.map?.dispose();
    this.material.normalMap?.dispose();
    this.material.map = garmentAlbedo(manifest, geometry, colour);
    const normal = weaveNormal(fabric);
    const span = Math.max(
      geometry.bounds.maxX - geometry.bounds.minX,
      geometry.bounds.maxZ - geometry.bounds.minZ,
    );
    normal.repeat.set(span / 0.08, span / 0.08);
    this.material.normalMap = normal;
    this.material.normalScale.set(0.6, 0.6);
    this.material.roughness = fabric.roughness;
    this.material.needsUpdate = true;
    this.mesh.visible = true;

    this.binding = createThreeBinding({
      renderer: this.stage.renderer,
      world,
      body,
      mesh: this.mesh,
    });
    this.sync = createThreeSyncGroup({
      renderer: this.stage.renderer,
      world,
      bindings: [this.binding],
    });
    this.stream = body.createReadbackStream();
    this.proxyPositions = new Float32Array(spawnPos);
    this.proxyGeometry.setAttribute('position', new THREE.BufferAttribute(this.proxyPositions, 3));
    this.proxyGeometry.setIndex(new THREE.BufferAttribute(geometry.triangles, 1));
    this.proxyBoundsSeq = -1;
    await this.stage.warmup();
    this.nanReported = false;
    this.generation++;
  }

  reset(): void {
    if (!this.body) return;
    this.releaseAll();
    this.body.reset(this.spawnPositions);
    this.proxyPositions.set(this.spawnPositions);
    this.proxySeq++;
    this.nanReported = false;
    this.generation++;
  }

  checkpoint(): Float32Array | null {
    return this.body ? new Float32Array(this.proxyPositions) : null;
  }

  restore(positions: Float32Array): void {
    if (!this.body || positions.length !== this.proxyPositions.length) return;
    this.releaseAll();
    this.body.reset(positions);
    this.proxyPositions.set(positions);
    this.proxySeq++;
    this.generation++;
  }

  grab(id: HandleId, vertex: number, target: Vec3): void {
    if (!this.body || !this.bundle) return;
    // The port is the last line of defence for the solver: ignore impossible requests.
    if (!Number.isInteger(vertex) || vertex < 0 || vertex >= this.bundle.geometry.vertexCount)
      return;
    this.releaseHandle(id);
    const at = new THREE.Vector3(
      this.proxyPositions[vertex * 3]!,
      this.proxyPositions[vertex * 3 + 1]!,
      this.proxyPositions[vertex * 3 + 2]!,
    );
    const isPin = id !== 'hand';
    // Force cap scales with garment weight so heavy towels can still be lifted.
    const mass = this.bundle.geometry.area * this.bundle.fabric.density;
    const maxForce = isPin ? 2.5 : Math.min(6, Math.max(1.2, mass * 9.81 * 2.5));
    const grab = this.body.grab(vertex, [at.x, at.y, at.z], {
      stiffness: isPin ? 600 : 220 * (maxForce / 1.2),
      maxForce,
      damping: 0.6,
      radius: isPin ? 0.018 : this.bundle.manifest.grabRadius,
    });
    const reach = clampToReach(target[0], target[1], target[2]);
    const desired = reach ? new THREE.Vector3(...reach) : at.clone();
    // Hold the cloth where it lies. Pulling a pinned upper layer down to the table drags it
    // into the layers below, and the pin and the contact barrier then fight (the cloth shakes).
    if (isPin)
      desired.y = THREE.MathUtils.clamp(at.y, TABLE.topY + PIN_HEIGHT, TABLE.topY + PIN_MAX_HEIGHT);
    this.handles.set(id, { grab, vertex, current: at, desired });
  }

  moveHandle(id: HandleId, target: Vec3): void {
    const h = this.handles.get(id);
    if (!h) return;
    const reach = clampToReach(target[0], target[1], target[2]);
    if (reach) h.desired.set(...reach);
  }

  releaseHandle(id: HandleId): void {
    const h = this.handles.get(id);
    if (!h) return;
    h.grab.release();
    this.handles.delete(id);
  }

  releaseAll(): void {
    for (const id of [...this.handles.keys()]) this.releaseHandle(id);
  }

  handlePosition(id: HandleId): THREE.Vector3 | null {
    return this.handles.get(id)?.current ?? null;
  }

  handleIds(): HandleId[] {
    return [...this.handles.keys()];
  }

  /**
   * Height of the cloth's top surface within `radius` of (x, z), ignoring cloth carried higher
   * than `below` (so a marker sits on the stack, not on a layer passing over it). Null if bare.
   */
  surfaceTop(x: number, z: number, radius: number, below = 0.04): number | null {
    const p = this.proxyPositions;
    const r2 = radius * radius;
    let top: number | null = null;
    for (let i = 0; i < p.length; i += 3) {
      const dx = p[i]! - x;
      const dz = p[i + 2]! - z;
      const y = p[i + 1]!;
      if (dx * dx + dz * dz <= r2 && y - TABLE.topY < below && (top === null || y > top)) top = y;
    }
    return top;
  }

  private frame(dt: number) {
    if (!this.world || !this.sync || !this.body) return;
    // Expected simulated time this frame (bounded by maxSubsteps).
    const cap = this.world.fixedDt * (this.worldQuality === 'performance' ? 3 : 4);
    const simDt = Math.min(dt, cap);
    let moved = false;
    for (const h of this.handles.values()) {
      const d = h.current.distanceTo(h.desired);
      if (d > 1e-6) {
        // Dragging low across a stack is where contact can tunnel: move more carefully there.
        const low = Math.min(h.current.y, h.desired.y) - TABLE.topY < LOW_HANDLE_Y;
        const step = (low ? HANDLE_SPEED_LOW : HANDLE_SPEED) * simDt;
        h.current.lerp(h.desired, Math.min(1, step / d));
        h.grab.setTarget([h.current.x, h.current.y, h.current.z]);
        moved = true;
      }
    }
    // Moving a grab's target doesn't wake sleeping cloth by itself (grab and release do).
    if (moved && this.body.isSleeping) this.body.wake();
    const substeps = this.sync.advanceAndSync(dt);
    this.simTime += substeps * this.world.fixedDt;
    if (this.stream) {
      this.stream.scheduleReadback();
      if (this.stream.consumeLatest(this.proxyPositions)) this.proxySeq++;
    }
  }

  /** Ray-pick the cloth's current surface. Returns the nearest vertex of the hit face. */
  pick(ray: THREE.Ray): { vertex: number; point: THREE.Vector3 } | null {
    if (!this.body) return null;
    const attr = this.proxyGeometry.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
    if (this.proxyBoundsSeq !== this.proxySeq) {
      this.proxyGeometry.computeBoundingSphere();
      this.proxyBoundsSeq = this.proxySeq;
    }
    this.raycaster.ray.copy(ray);
    const hit = this.raycaster.intersectObject(this.proxy, false)[0];
    if (!hit?.face) return null;
    let best = hit.face.a;
    let bestD = Infinity;
    const p = this.proxyPositions;
    for (const v of [hit.face.a, hit.face.b, hit.face.c]) {
      const d = hit.point.distanceToSquared(
        new THREE.Vector3(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]),
      );
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    return { vertex: best, point: hit.point.clone() };
  }

  vertexPosition(v: number): THREE.Vector3 {
    const p = this.proxyPositions;
    return new THREE.Vector3(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
  }

  async readMotion(): Promise<MotionStats> {
    const body = this.body;
    const generation = this.generation;
    if (!body) return { generation, p95: 0, mean: 0, max: 0 };
    return { generation, ...speedStats(await body.readVelocities()) };
  }

  async readSnapshot(): Promise<ClothSnapshot> {
    const body = this.body;
    const generation = this.generation;
    if (!body) throw new Error('No garment loaded');
    const [positions, velocities] = await Promise.all([
      body.readPositions(),
      body.readVelocities(),
    ]);
    const m = speedStats(velocities);
    return {
      generation,
      positions: new Float32Array(positions),
      motion: { p95: m.p95, mean: m.mean },
    };
  }

  async readDiagnostics() {
    return this.world?.readDiagnostics() ?? null;
  }

  get loadedVertexCount(): number {
    return this.body?.vertexCount ?? 0;
  }

  get precision(): string {
    return this.world?.precision ?? 'n/a';
  }

  dispose() {
    this.offFrame();
    this.disposeBody();
    this.world?.dispose();
    this.world = null;
    this.mesh.geometry.dispose();
    this.material.map?.dispose();
    this.material.normalMap?.dispose();
    this.material.dispose();
    this.faultListeners.clear();
  }
}

export function speedStats(v: Float32Array): { p95: number; mean: number; max: number } {
  const n = v.length / 3;
  if (n === 0) return { p95: 0, mean: 0, max: 0 };
  const s = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const sp = Math.hypot(v[i * 3]!, v[i * 3 + 1]!, v[i * 3 + 2]!);
    s[i] = sp;
    sum += sp;
  }
  s.sort();
  return { p95: s[Math.floor(n * 0.95)]!, mean: sum / n, max: s[n - 1]! };
}
