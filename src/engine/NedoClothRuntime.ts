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
import { attribute, materialColor, mix, uniform } from 'three/tsl';
import { createWorld } from 'nedo-web-sim';
import type { ClothBody, GrabHandle, World, WorldOptions } from 'nedo-web-sim';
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
import { spanVertices } from '../domain/folding/assists';
import { grabPatchWeights } from '../domain/folding/grabPatch';
import {
  boundaryMask,
  patchFrame,
  patchVertices,
  pinchLayers,
  separateLayers,
} from '../domain/folding/pinch';
import { TABLE, clampToReach } from '../domain/table';
import type { Stage } from './Stage';
import { PositionReadback } from './PositionReadback';
import { SmoothClothSurface } from './SmoothClothSurface';
import { garmentAlbedo, weaveNormal } from './textures';

const SPAWN_HEIGHT = 0.004;
/** Max handle target speed in m/s of simulated time, high above the table / skimming it. */
const HANDLE_SPEED = 1.1;
const HANDLE_SPEED_LOW = 0.45;
/** Below this height above the table the hand drags cloth across other layers. */
const LOW_HANDLE_Y = 0.035;
/** Pins hold the cloth where it lies, up to this high above the table (a folded stack). */
const PIN_MAX_HEIGHT = 0.03;
/** A pin through a stacked edge also pins the layers within this reach of it (m). */
const PIN_REACH = 0.018;
/** A hand at a stacked edge holds at most this many layers (domain/folding/pinch.ts). */
const PINCH_LAYERS = 4;
const PINCH_DEPTH = 0.03;
/** Pinched layers are held at least this far apart along the cloth's normal (m). */
const PINCH_GAP = 0.003;
/** Each frame the pinch frame turns this share of the way to the cloth's measured frame. */
const PINCH_FRAME_FOLLOW = 0.35;
/** Frame axes this close to the measured ones (cos of about 1°) count as unchanged. */
const FRAME_STILL = Math.cos((1 * Math.PI) / 180);
/**
 * The hand never carries cloth lower than this above the cloth already lying under it (m). Held
 * cloth pulled down into a stack is pressed through it by the grab, which is how drags tangle.
 */
const FLOOR_CLEARANCE = 0.004;
/** How wide the floor looks under the hand (m), and how far ahead along its path. */
const FLOOR_RADIUS = 0.012;
const FLOOR_LOOKAHEAD = 0.025;
/** Only cloth this low counts as lying on the table: a stack, not cloth carried over it (m). */
const FLOOR_MAX_HEIGHT = 0.05;
/** Most extra points a hand span holds along the edge (evenly spread). */
const SPAN_POINTS = 8;
/** Grab patch tint by layers held (1, 2, 3, 4+): deeper for a thicker stack. */
const GRAB_TINT = [0xee7d50, 0xe0562b, 0xb63a17, 0x7a2510];
/** Tint strength while hovering / while the hand holds the cloth. */
const TINT_HOVER = 0.7;
const TINT_HELD = 0.85;

/** What holds one point of cloth: a soft grab (the hand) or a hard pin. */
type Hold = Pick<GrabHandle, 'setTarget' | 'release'>;

interface Handle {
  grab: Hold;
  vertex: number;
  current: THREE.Vector3;
  desired: THREE.Vector3;
  /**
   * The other layers pinched with the grabbed one, each held at fixed coordinates in the grabbed
   * patch's own frame (along its two tangents and its normal), so the stack keeps its order as
   * the fold turns it over.
   */
  layers: { grab: Hold; local: THREE.Vector3 }[];
  /** The grabbed patch (flat-pattern neighbours) whose frame carries the pinched layers. */
  patch: number[];
  /** Smoothed frame of the grabbed patch: tangent, normal, tangent. */
  frame: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  /**
   * Per vertex: distance in the flat pattern to the nearest point this hand holds. Cloth near
   * what is held hangs from the hand, so it is not part of the stack underneath.
   */
  heldDistance: Float32Array | null;
  /** Lowest the hand may go here: just above the cloth lying under it (-Infinity: no limit). */
  floor: number;
  /** Every vertex a solver grab is anchored at (the grabbed one first), for the tint. */
  anchors: number[];
  /** Layers held at the grabbed point (1 + pinched layers). */
  layerCount: number;
}

export type SolverQuality = Settings['quality'];

function worldOptions(device: GPUDevice, q: SolverQuality): WorldOptions {
  return {
    device,
    // Spread each frame's hand motion over its substeps. Without this a grab's target jumps a
    // whole frame's travel (up to 18 mm) on the first substep, further than the 2 mm contact
    // barrier can stop, and the held cloth is yanked through the layer below.
    kinematicInterpolation: true,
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
  private readback: PositionReadback | null = null;
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.MeshStandardNodeMaterial;
  /** The finely tessellated surface actually drawn (`mesh` is the solver's coarse sheet). */
  private smooth: SmoothClothSurface | null = null;
  private smoothActive = false;
  private proxyPositions = new Float32Array(0);
  private readonly proxyGeometry = new THREE.BufferGeometry();
  private readonly proxy: THREE.Mesh;
  private proxySeq = 0;
  private proxyBoundsSeq = -1;
  private spawnPositions = new Float32Array(0);
  private bundle: LevelBundle | null = null;
  /** Hand span assist (domain/folding/assists.ts): length of edge the hand holds (m). */
  handSpan = 0;
  /** Grabs on a stacked edge hold every layer there (domain/folding/pinch.ts). */
  pinchEnabled = true;
  /** Vertices where a pinch can reach under the layers, for `bundle`. */
  private pinchEdge: { bundle: LevelBundle; edge: Uint8Array } | null = null;
  private readonly handles = new Map<HandleId, Handle>();
  /** How many pins hold each pinned vertex (two pins can share one), so release unpins last. */
  private readonly pinCount = new Map<number, number>();
  private readonly faultListeners = new Set<(f: RuntimeFault) => void>();
  private readonly raycaster = new THREE.Raycaster();
  private lastHit: { vertex: number; point: THREE.Vector3 } | null = null;
  private quality: SolverQuality = 'balanced';
  private readonly offFrame: () => void;
  private nanReported = false;
  /** Simulated seconds advanced (for diagnostics and tests). */
  simTime = 0;
  /** Per-vertex grab tint weight (0..1), painted on the cloth by its material. */
  private tint = new Float32Array(0);
  private tintAttr: THREE.BufferAttribute | null = null;
  private tintKey = '';
  private readonly tintColor = uniform(new THREE.Color(GRAB_TINT[0]));
  private readonly tintStrength = uniform(0);

  constructor(private readonly stage: Stage) {
    this.material = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.9 });
    // The cloth's own colour, blended toward the grab tint where a grab holds (see `previewGrab`).
    const w = attribute<'float'>('grabTint', 'float').mul(this.tintStrength);
    this.material.colorNode = mix(materialColor, this.tintColor, w);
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
    this.readback?.dispose();
    this.readback = null;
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
    this.tint = new Float32Array(n);
    this.tintAttr = new THREE.BufferAttribute(this.tint, 1);
    geom.setAttribute('grabTint', this.tintAttr);
    this.tintKey = '';
    this.tintStrength.value = 0;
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
    this.readback = new PositionReadback(body.createReadbackStream());
    // Draw the smooth refined surface when the GPU path is there; otherwise the coarse sheet.
    const device = getWebGPUDevice(this.stage.renderer);
    if (!this.smooth && device) {
      this.smooth = new SmoothClothSurface(this.stage.renderer, device, this.material);
      this.stage.scene.add(this.smooth.mesh);
    }
    this.smoothActive = this.smooth?.attach(geometry, spawnPos) ?? false;
    this.mesh.visible = !this.smoothActive;
    this.proxyPositions = new Float32Array(spawnPos);
    this.proxyGeometry.setAttribute('position', new THREE.BufferAttribute(this.proxyPositions, 3));
    this.proxyGeometry.setIndex(new THREE.BufferAttribute(geometry.triangles, 1));
    this.proxySeq++;
    await this.stage.warmup();
    this.nanReported = false;
    this.generation++;
  }

  reset(): void {
    this.restore(this.spawnPositions);
    this.nanReported = false;
  }

  checkpoint(): Float32Array | null {
    return this.body ? new Float32Array(this.proxyPositions) : null;
  }

  restore(positions: Float32Array): void {
    if (!this.body || positions.length !== this.proxyPositions.length) return;
    this.releaseAll();
    this.body.reset(positions);
    const previous = this.readback;
    this.readback = new PositionReadback(this.body.createReadbackStream());
    previous?.dispose();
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
    if (isPin) {
      this.pinAt(id, vertex, at);
      return;
    }
    // Force cap scales with garment weight so heavy towels can still be lifted.
    const mass = this.bundle.geometry.area * this.bundle.fabric.density;
    const maxForce = Math.min(6, Math.max(1.2, mass * 9.81 * 2.5));
    const radius = this.bundle.manifest.grabRadius;
    const options = {
      stiffness: 220 * (maxForce / 1.2),
      maxForce,
      damping: 0.6,
      radius,
    };
    const grab = this.body.grab(vertex, [at.x, at.y, at.z], options);
    const others = this.heldWith(vertex, radius, false);
    const geometry = this.bundle.geometry;
    const patch = patchVertices(geometry, vertex, Math.max(radius, 1.6 * geometry.edgeLength));
    const f = patchFrame(geometry, this.proxyPositions, patch);
    const frame: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = f
      ? [new THREE.Vector3(...f.t1), new THREE.Vector3(...f.n), new THREE.Vector3(...f.t2)]
      : [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1)];
    // Where each other layer sits in the grabbed patch's frame. Along the normal, spread them
    // to at least a gap apart (in their stack order) so no grab pulls one layer into another.
    const p = this.proxyPositions;
    const locals = others.map((v) => {
      const o = new THREE.Vector3(p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!).sub(at);
      return new THREE.Vector3(o.dot(frame[0]), o.dot(frame[1]), o.dot(frame[2]));
    });
    const gap = Math.max(PINCH_GAP, this.bundle.fabric.thickness);
    const heights = separateLayers(
      locals.map((l) => l.y),
      gap,
    );
    locals.forEach((l, i) => (l.y = heights[i]!));
    const layers = others.map((v, i) => ({
      grab: this.body!.grab(v, [p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!], options),
      local: locals[i]!,
    }));
    const reach = clampToReach(target[0], target[1], target[2]);
    const desired = reach ? new THREE.Vector3(...reach) : at.clone();
    const anchors = [vertex, ...others];
    const handle: Handle = {
      grab,
      vertex,
      current: at,
      desired,
      layers,
      patch,
      frame,
      heldDistance: restDistanceTo(geometry, anchors),
      floor: -Infinity,
      anchors,
      layerCount: 1 + this.pinch(vertex, radius).length,
    };
    this.handles.set(id, handle);
    // Place the layers in the frame now, so their grabs start where the frame says.
    this.place(handle);
  }

  /**
   * Pin the cloth at `vertex` exactly where it lies, and the other layers pinched there where
   * each of them lies. A pin is a hard constraint, not a spring: placing it moves nothing, and
   * pulling the cloth stretches the cloth around it instead of dragging the pin along.
   */
  private pinAt(id: HandleId, vertex: number, at: THREE.Vector3) {
    const body = this.body;
    if (!body) return;
    const p = this.proxyPositions;
    const hold = (v: number): Hold => {
      // Pin at the vertex's exact current position, captured on the GPU (the CPU copy lags a
      // frame or two). Cloth carried in the air comes down to the top of a tall stack at most.
      const top = TABLE.topY + PIN_MAX_HEIGHT;
      if (p[v * 3 + 1]! > top)
        body.pinVertex(v, [p[v * 3]!, top, p[v * 3 + 2]!], { teleport: true });
      else body.pinVertex(v);
      this.pinCount.set(v, (this.pinCount.get(v) ?? 0) + 1);
      return {
        setTarget: (t) => body.setPinTargets([v], Float32Array.from(t), { teleport: true }),
        release: () => {
          const n = (this.pinCount.get(v) ?? 1) - 1;
          if (n > 0) return void this.pinCount.set(v, n);
          this.pinCount.delete(v);
          if (!body.isDisposed) body.unpinVertex(v);
        },
      };
    };
    const others = this.heldWith(vertex, PIN_REACH, true);
    const here = at.clone();
    here.y = Math.min(here.y, TABLE.topY + PIN_MAX_HEIGHT);
    this.handles.set(id, {
      grab: hold(vertex),
      vertex,
      current: here,
      desired: here.clone(),
      layers: others.map((v) => ({ grab: hold(v), local: new THREE.Vector3() })),
      patch: [],
      frame: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1)],
      heldDistance: null,
      floor: -Infinity,
      anchors: [vertex, ...others],
      layerCount: 1 + others.length,
    });
    // A pin changes no target the sleeping solver watches: wake it so the pin takes hold.
    body.wake();
  }

  /** The hand has reached where it was sent (lifted over any cloth in the way). */
  handleArrived(id: HandleId): boolean {
    const h = this.handles.get(id);
    if (!h) return true;
    return h.current.distanceTo(this.effectiveTarget(h)) < 1e-4;
  }

  /** Top of the cloth lying under a hand (what it would set the held cloth on), or null if bare. */
  handFloor(id: HandleId): number | null {
    const h = this.handles.get(id);
    return h && Number.isFinite(h.floor) ? h.floor - FLOOR_CLEARANCE : null;
  }

  private effectiveTarget(h: Handle): THREE.Vector3 {
    const t = h.desired.clone();
    if (h.floor > t.y) t.y = Math.min(h.floor, TABLE.topY + FLOOR_MAX_HEIGHT);
    return t;
  }

  /**
   * Top of the cloth lying on the table within `FLOOR_RADIUS` of (x, z), plus clearance, ignoring
   * cloth this hand holds or that hangs from it: cloth within reach of the hand's grip in the flat
   * pattern (the reach grows with the hand's height, as more cloth hangs below a higher hand).
   */
  private floorAt(h: Handle, x: number, z: number): number {
    const held = h.heldDistance;
    if (!held || !this.bundle) return -Infinity;
    const lift = Math.max(0, h.current.y - TABLE.topY);
    const reach = 1.5 * this.bundle.manifest.grabRadius + 1.5 * lift;
    const p = this.proxyPositions;
    const r2 = FLOOR_RADIUS * FLOOR_RADIUS;
    const maxY = TABLE.topY + FLOOR_MAX_HEIGHT;
    let top = -Infinity;
    for (let v = 0; v < held.length; v++) {
      if (held[v]! < reach) continue;
      const y = p[v * 3 + 1]!;
      if (y > maxY || y <= top) continue;
      const dx = p[v * 3]! - x;
      const dz = p[v * 3 + 2]! - z;
      if (dx * dx + dz * dz <= r2) top = y;
    }
    return top + FLOOR_CLEARANCE;
  }

  /**
   * Refit the hand's grabbed patch frame to the latest cloth pose, smoothly. Returns whether it
   * turned enough to move the pinched layers: readback noise alone must not keep the cloth awake.
   * Pins hold still, so their frame stays as it was at the grab.
   */
  private followFrame(h: Handle): boolean {
    if (!this.bundle || h.layers.length === 0 || !h.heldDistance) return false;
    const f = patchFrame(this.bundle.geometry, this.proxyPositions, h.patch);
    if (!f) return false;
    const [t1, n, t2] = h.frame;
    const nn = new THREE.Vector3(...f.n);
    const nt = new THREE.Vector3(...f.t1);
    // The cloth turns continuously; a sudden reversal is a bad fit (a crumpled patch), not motion.
    if (nn.dot(n) < 0) return false;
    if (nn.dot(n) > FRAME_STILL && nt.dot(t1) > FRAME_STILL) return false;
    n.lerp(nn, PINCH_FRAME_FOLLOW).normalize();
    t1.lerp(nt, PINCH_FRAME_FOLLOW);
    t1.addScaledVector(n, -t1.dot(n)).normalize();
    t2.crossVectors(n, t1);
    return true;
  }

  /**
   * The other vertices a grab at `vertex` takes hold of. At a stacked edge the fingers close on
   * every layer, not just the top one. With the hand span assist the hand also holds a stretch of
   * the edge, each point pinched the same way.
   */
  private heldWith(vertex: number, radius: number, isPin: boolean): number[] {
    const held = [...this.pinch(vertex, radius)];
    if (!isPin) for (const v of this.spanPoints(vertex)) held.push(v, ...this.pinch(v, radius));
    return [...new Set(held)].filter((v) => v !== vertex);
  }

  /**
   * Tint the cloth the hand holds, or would hold if it grabbed `vertex` now (null: nothing under
   * the pointer). Uses the same anchors as `grab` and the solver's own patch rule, and deepens the
   * colour with the number of layers taken.
   */
  previewGrab(vertex: number | null): void {
    if (!this.bundle || !this.tintAttr) return;
    const held = this.handles.get('hand');
    let anchors: number[] = [];
    let layerCount = 1;
    let strength = 0;
    if (held) {
      anchors = held.anchors;
      layerCount = held.layerCount;
      strength = TINT_HELD;
    } else if (vertex !== null && vertex >= 0 && vertex < this.bundle.geometry.vertexCount) {
      const radius = this.bundle.manifest.grabRadius;
      anchors = [vertex, ...this.heldWith(vertex, radius, false)];
      layerCount = 1 + this.pinch(vertex, radius).length;
      strength = TINT_HOVER;
    }
    this.tintStrength.value = strength;
    const key = strength ? `${layerCount}:${anchors.join(',')}` : '';
    if (key === this.tintKey) return;
    this.tintKey = key;
    this.tintColor.value.setHex(GRAB_TINT[Math.min(layerCount, GRAB_TINT.length) - 1]!);
    grabPatchWeights(this.bundle.geometry, anchors, this.bundle.manifest.grabRadius, this.tint);
    // The solver weights fall off steeply (a neighbour holds ~10%): lift them so the whole held
    // patch reads, not just the centre vertex under the ring.
    for (let i = 0; i < this.tint.length; i++)
      if (this.tint[i]! > 0) this.tint[i] = this.tint[i]! ** 0.35;
    this.tintAttr.needsUpdate = true;
    if (this.smoothActive) this.smooth?.setTint(this.tint);
  }

  private spanPoints(vertex: number): number[] {
    if (!this.bundle || this.handSpan <= 0) return [];
    const all = spanVertices(this.bundle.geometry, vertex, this.handSpan);
    const stride = Math.max(1, Math.ceil(all.length / SPAN_POINTS));
    return all.filter((_, i) => i % stride === stride - 1);
  }

  private pinch(vertex: number, radius: number): number[] {
    const bundle = this.bundle;
    if (!bundle || !this.pinchEnabled) return [];
    if (this.pinchEdge?.bundle !== bundle)
      this.pinchEdge = { bundle, edge: boundaryMask(bundle.geometry) };
    return pinchLayers(bundle.geometry, this.pinchEdge.edge, this.proxyPositions, vertex, {
      radius,
      depth: PINCH_DEPTH,
      maxLayers: PINCH_LAYERS,
    });
  }

  /** Move a handle's solver grabs to its current point. */
  private place(h: Handle) {
    const c = h.current;
    h.grab.setTarget([c.x, c.y, c.z]);
    // Pinched layers keep their place in the grabbed patch's frame. A fold turns that frame over,
    // and the stack with it: the layer that lay under the grabbed one ends up on top of it.
    const [t1, n, t2] = h.frame;
    for (const l of h.layers) {
      const x = c.x + t1.x * l.local.x + n.x * l.local.y + t2.x * l.local.z;
      const y = c.y + t1.y * l.local.x + n.y * l.local.y + t2.y * l.local.z;
      const z = c.z + t1.z * l.local.x + n.z * l.local.y + t2.z * l.local.z;
      l.grab.setTarget([x, Math.max(TABLE.topY + 0.001, y), z]);
    }
  }

  moveHandle(id: HandleId, target: Vec3): void {
    const h = this.handles.get(id);
    // Pins stay exactly where they were put.
    if (!h || !h.heldDistance) return;
    const reach = clampToReach(target[0], target[1], target[2]);
    if (reach) h.desired.set(...reach);
  }

  releaseHandle(id: HandleId): void {
    const h = this.handles.get(id);
    if (!h) return;
    h.grab.release();
    for (const l of h.layers) l.grab.release();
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
      // Keep the held cloth above whatever lies under the hand, here and a little way ahead.
      if (h.heldDistance) {
        const ahead = new THREE.Vector3(h.desired.x - h.current.x, 0, h.desired.z - h.current.z);
        const reach = Math.min(FLOOR_LOOKAHEAD, ahead.length());
        if (reach > 1e-6) ahead.setLength(reach);
        h.floor = Math.max(
          this.floorAt(h, h.current.x, h.current.z),
          this.floorAt(h, h.current.x + ahead.x, h.current.z + ahead.z),
        );
      }
      const turned = this.followFrame(h);
      const target = this.effectiveTarget(h);
      const d = h.current.distanceTo(target);
      if (d > 1e-6 || turned) {
        // Dragging low across a stack is where contact can tunnel: move more carefully there.
        const low = Math.min(h.current.y, target.y) - TABLE.topY < LOW_HANDLE_Y;
        const step = (low ? HANDLE_SPEED_LOW : HANDLE_SPEED) * simDt;
        if (d > 1e-6) h.current.lerp(target, Math.min(1, step / d));
        this.place(h);
        moved = true;
      }
    }
    // Moving a grab's target doesn't wake sleeping cloth by itself (grab and release do).
    if (moved && this.body.isSleeping) this.body.wake();
    // The world has one body. After its final sleeping pose has reached both meshes,
    // advance the same fixed-step clock without copying unchanged GPU buffers to Three.
    const atRest = this.body.isSleeping && this.readback?.atRest;
    const substeps = atRest ? this.world.advance(dt) : this.sync.advanceAndSync(dt);
    this.simTime += substeps * this.world.fixedDt;
    if (atRest) return;
    if (this.smoothActive) this.smooth?.copyFrom(this.body.getPositionBufferView());
    this.stage.requestRender();
    if (this.readback?.update(this.proxyPositions, this.body.isSleeping)) this.proxySeq++;
  }

  /** Ray-pick the cloth's current surface. Returns the nearest vertex of the hit face. */
  pick(ray: THREE.Ray): { vertex: number; point: THREE.Vector3 } | null {
    if (!this.body) return null;
    // Several display frames can share one readback. Reuse hits (including misses)
    // only for the exact same ray and proxy pose.
    if (this.proxyBoundsSeq === this.proxySeq && this.raycaster.ray.equals(ray)) {
      return this.lastHit && { vertex: this.lastHit.vertex, point: this.lastHit.point.clone() };
    }
    if (this.proxyBoundsSeq !== this.proxySeq) {
      this.proxyGeometry.computeBoundingSphere();
      this.proxyBoundsSeq = this.proxySeq;
    }
    this.raycaster.ray.copy(ray);
    const hit = this.raycaster.intersectObject(this.proxy, false)[0];
    this.lastHit = null;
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
    this.lastHit = { vertex: best, point: hit.point };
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
    this.smooth?.dispose();
    this.smooth = null;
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

/** Per vertex: distance in the flat pattern to the nearest of `anchors`. */
function restDistanceTo(
  geometry: { positions: Float32Array; vertexCount: number },
  anchors: readonly number[],
): Float32Array {
  const rest = geometry.positions;
  const out = new Float32Array(geometry.vertexCount).fill(Infinity);
  for (const a of anchors) {
    const ax = rest[a * 3]!;
    const az = rest[a * 3 + 2]!;
    for (let v = 0; v < out.length; v++) {
      const d = Math.hypot(rest[v * 3]! - ax, rest[v * 3 + 2]! - az);
      if (d < out[v]!) out[v] = d;
    }
  }
  return out;
}
