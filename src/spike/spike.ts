/**
 * M0 feasibility spike (dev only, served at /spike.html).
 *
 * The smallest documented NeDO scene: one towel on a table, mouse grab with lift,
 * reset, picking against a CPU proxy fed by an async readback stream, and the shared
 * WebGPU device binding. Exposes `window.__spike` so Playwright can drive scripted
 * folds and collect frame timings on real hardware.
 */
import * as THREE from 'three/webgpu';
import { ClothPresets, createClothGrid, createWorld } from 'nedo-web-sim';
import type { GrabHandle } from 'nedo-web-sim';
import {
  createGeometryFromCloth,
  createThreeBinding,
  createThreeSyncGroup,
  getWebGPUDevice,
} from 'nedo-web-sim/three';
import { countTriangleIntersections } from 'nedo-web-sim/testing';

const params = new URLSearchParams(location.search);
const SEG_X = Number(params.get('sx') ?? 30);
const SEG_Z = Number(params.get('sz') ?? 21);
const ITER = Number(params.get('iter') ?? 5);
const DT = 1 / Number(params.get('hz') ?? 240);
const NOSIM = params.has('nosim');
const NOSHADOW = params.has('noshadow');

const hud = document.getElementById('hud')!;

async function main() {
  if (!('gpu' in navigator)) {
    hud.textContent = 'WebGPU unavailable';
    (window as unknown as { __spike: unknown }).__spike = { error: 'no-webgpu' };
    return;
  }
  const renderer = new THREE.WebGPURenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = !NOSHADOW;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  document.body.appendChild(renderer.domElement);
  await renderer.init();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe9e1d4);
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.01, 20);
  camera.position.set(0, 0.95, 0.85);
  camera.lookAt(0, 0, 0.02);

  scene.add(new THREE.HemisphereLight(0xfff4e6, 0x8a7a66, 1.2));
  const sun = new THREE.DirectionalLight(0xfff0dd, 2.2);
  sun.position.set(0.6, 1.6, 0.8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -0.8;
  sun.shadow.camera.right = 0.8;
  sun.shadow.camera.top = 0.8;
  sun.shadow.camera.bottom = -0.8;
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  const table = new THREE.Mesh(
    new THREE.BoxGeometry(1.2, 0.04, 0.8),
    new THREE.MeshStandardMaterial({ color: 0xb08a5e, roughness: 0.7 }),
  );
  table.position.y = -0.02;
  table.receiveShadow = true;
  scene.add(table);

  const sharedDevice = getWebGPUDevice(renderer);
  if (!sharedDevice) throw new Error('WebGPURenderer did not initialise a WebGPU device');
  const world = await createWorld({
    device: sharedDevice,
    fixedDt: DT,
    maxSubsteps: 4,
    solverIterations: ITER,
    precision: (params.get('prec') as 'auto' | 'fp32' | null) ?? 'auto',
    contact: {
      refreshMode: params.get('refresh') === 'substep' ? 'substep' : 'dat-exact',
      selfContact: params.get('self') !== '0',
      dat: params.get('dat') !== '0',
      clothContactStiffness: Number(params.get('ck') ?? 1000),
      queryRadius: Number(params.get('qr') ?? 0.01),
      restExclusionRadius: Number(params.get('rex') ?? 0),
    },
    preloadPipelines: ['cloth', 'selfContact', 'skinning'],
  });
  let nanCount = 0;
  world.on('nanDetected', () => nanCount++);
  world.addCollider({
    type: 'box',
    center: [0, -0.02, 0],
    halfExtents: [0.6, 0.02, 0.4],
    friction: 0.35, // matches the game table (NedoClothRuntime)
  });
  world.addCollider({ type: 'plane', normal: [0, 1, 0], offset: -0.75 });

  const grid = createClothGrid({
    width: 0.5,
    height: 0.35,
    segmentsX: SEG_X,
    segmentsY: SEG_Z,
    center: [0, 0.006, 0],
  });
  const rest = grid.positions.slice();
  const cloth = world.addCloth({
    positions: grid.positions,
    triangles: grid.triangles,
    material: {
      ...ClothPresets.cotton,
      strainDamping: Number(params.get('sdamp') ?? 0.002),
      dampingRate: Number(params.get('damp') ?? 0.4),
      clothFriction: Number(params.get('cf') ?? 0.6),
    },
  });

  const geom = createGeometryFromCloth(grid.positions, grid.triangles, grid.uvs);
  const mesh = new THREE.Mesh(
    geom,
    new THREE.MeshStandardMaterial({ color: 0x6f9e78, roughness: 0.9, side: THREE.DoubleSide }),
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  const binding = createThreeBinding({ renderer, world, body: cloth, mesh });
  const sync = createThreeSyncGroup({ renderer, world, bindings: [binding] });

  // CPU proxy for picking, fed by a non-blocking readback stream.
  const proxyPos = grid.positions.slice();
  const proxyGeom = new THREE.BufferGeometry();
  proxyGeom.setAttribute('position', new THREE.BufferAttribute(proxyPos, 3));
  proxyGeom.setIndex(new THREE.BufferAttribute(grid.triangles, 1));
  const proxy = new THREE.Mesh(proxyGeom, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const stream = cloth.createReadbackStream();
  let proxySeq = 0;

  const marker = new THREE.Mesh(
    new THREE.SphereGeometry(0.008),
    new THREE.MeshBasicMaterial({ color: 0xd9534f }),
  );
  marker.visible = false;
  scene.add(marker);

  await renderer.compileAsync(scene, camera);
  renderer.render(scene, camera);

  // --- interaction -------------------------------------------------------
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let grab: GrabHandle | null = null;
  let lift = 0.06;
  const target = new THREE.Vector3();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const grabOpts = { stiffness: 220, maxForce: 1.2, damping: 0.6, radius: 0.025 };

  function pickVertex(clientX: number, clientY: number): number {
    ndc.set((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    proxyGeom.attributes.position!.needsUpdate = true;
    proxyGeom.computeBoundingSphere();
    const hit = raycaster.intersectObject(proxy, false)[0];
    if (!hit || !hit.face) return -1;
    let best = -1;
    let bestD = Infinity;
    for (const vi of [hit.face.a, hit.face.b, hit.face.c]) {
      const d = hit.point.distanceToSquared(
        new THREE.Vector3(proxyPos[vi * 3], proxyPos[vi * 3 + 1], proxyPos[vi * 3 + 2]),
      );
      if (d < bestD) {
        bestD = d;
        best = vi;
      }
    }
    return best;
  }

  function cursorTarget(clientX: number, clientY: number) {
    ndc.set((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    plane.constant = -lift;
    raycaster.ray.intersectPlane(plane, target);
  }

  function startGrab(vi: number, t: THREE.Vector3) {
    grab?.release();
    grab = cloth.grab(vi, [t.x, t.y, t.z], grabOpts);
    marker.visible = true;
    marker.position.copy(t);
  }
  function moveGrab(t: THREE.Vector3) {
    grab?.setTarget([t.x, t.y, t.z]);
    marker.position.copy(t);
  }
  function release() {
    grab?.release();
    grab = null;
    marker.visible = false;
  }

  renderer.domElement.addEventListener('pointerdown', (e) => {
    const vi = pickVertex(e.clientX, e.clientY);
    if (vi < 0) return;
    renderer.domElement.setPointerCapture(e.pointerId);
    cursorTarget(e.clientX, e.clientY);
    startGrab(vi, target);
  });
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (!grab) return;
    cursorTarget(e.clientX, e.clientY);
    moveGrab(target);
  });
  const end = () => release();
  renderer.domElement.addEventListener('pointerup', end);
  renderer.domElement.addEventListener('pointercancel', end);
  addEventListener('blur', end);
  renderer.domElement.addEventListener(
    'wheel',
    (e) => {
      lift = THREE.MathUtils.clamp(lift - e.deltaY * 0.0002, 0.01, 0.3);
      e.preventDefault();
    },
    { passive: false },
  );
  function reset() {
    release();
    cloth.reset(rest);
  }
  addEventListener('keydown', (e) => {
    if (e.key === 'r') reset();
  });
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  // --- loop & metrics ----------------------------------------------------
  const frameTimes: number[] = [];
  const workTimes: number[] = [];
  let prev = performance.now();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.05, (now - prev) / 1000);
    frameTimes.push(now - prev);
    if (frameTimes.length > 600) frameTimes.shift();
    prev = now;
    const t0 = performance.now();
    if (!NOSIM) sync.advanceAndSync(dt);
    stream.scheduleReadback();
    if (stream.consumeLatest(proxyPos)) proxySeq++;
    renderer.render(scene, camera);
    workTimes.push(performance.now() - t0);
    if (workTimes.length > 600) workTimes.shift();
  });

  const pct = (arr: number[], p: number) => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
  };
  setInterval(() => {
    hud.textContent =
      `verts ${cloth.vertexCount}  precision ${world.precision}  iter ${ITER}  dt 1/${Math.round(1 / DT)}\n` +
      `frame p50 ${pct(frameTimes, 0.5).toFixed(1)} ms  p95 ${pct(frameTimes, 0.95).toFixed(1)} ms\n` +
      `cpu work p95 ${pct(workTimes, 0.95).toFixed(2)} ms  nan ${nanCount}  proxy seq ${proxySeq}\n` +
      `drag: grab  wheel: lift (${(lift * 100).toFixed(0)} cm)  R: reset`;
  }, 250);

  // --- automation API ----------------------------------------------------
  const api = {
    ready: true,
    vertexCount: cloth.vertexCount,
    segments: [SEG_X, SEG_Z],
    precision: world.precision,
    async positions() {
      return Array.from(await cloth.readPositions());
    },
    async intersections() {
      return countTriangleIntersections(await cloth.readPositions(), grid.triangles);
    },
    async speedStats() {
      const v = await cloth.readVelocities();
      const sp: number[] = [];
      for (let i = 0; i < v.length; i += 3) sp.push(Math.hypot(v[i]!, v[i + 1]!, v[i + 2]!));
      sp.sort((a, b) => a - b);
      const mean = sp.reduce((a, b) => a + b, 0) / sp.length;
      let arg = 0;
      for (let i = 0; i < v.length; i += 3)
        if (Math.hypot(v[i]!, v[i + 1]!, v[i + 2]!) >= sp[sp.length - 1]!) arg = i / 3;
      return {
        max: sp[sp.length - 1]!,
        p95: sp[Math.floor(sp.length * 0.95)]!,
        mean,
        arg,
        simTime: world.simTime,
      };
    },
    async maxSpeed() {
      const v = await cloth.readVelocities();
      let m = 0;
      for (let i = 0; i < v.length; i += 3)
        m = Math.max(m, Math.hypot(v[i]!, v[i + 1]!, v[i + 2]!));
      return m;
    },
    grabVertex(vi: number, x: number, y: number, z: number) {
      startGrab(vi, new THREE.Vector3(x, y, z));
    },
    move(x: number, y: number, z: number) {
      moveGrab(new THREE.Vector3(x, y, z));
    },
    release,
    reset() {
      reset();
      frameTimes.length = 0;
      workTimes.length = 0;
    },
    pickAt(clientX: number, clientY: number) {
      return pickVertex(clientX, clientY);
    },
    /** Live-loop pacing over `ms`: frame interval percentiles and sim real-time factor. */
    async live(ms: number) {
      frameTimes.length = 0;
      workTimes.length = 0;
      const s0 = world.simTime;
      const t0 = performance.now();
      await new Promise((r) => setTimeout(r, ms));
      const rtf = (world.simTime - s0) / ((performance.now() - t0) / 1000);
      return {
        p50: pct(frameTimes, 0.5),
        p95: pct(frameTimes, 0.95),
        p99: pct(frameTimes, 0.99),
        rtf,
      };
    },
    /** GPU ms per substep, measured with the render loop paused. */
    async benchSteps(n: number) {
      const device = sharedDevice;
      renderer.setAnimationLoop(null);
      await device.queue.onSubmittedWorkDone();
      const t0 = performance.now();
      for (let i = 0; i < n; i++) world.step(1);
      await device.queue.onSubmittedWorkDone();
      const t1 = performance.now();
      world.step(n);
      await device.queue.onSubmittedWorkDone();
      const t2 = performance.now();
      return { perStepSeparate: (t1 - t0) / n, perStepBatched: (t2 - t1) / n };
    },
    project(x: number, y: number, z: number) {
      const v = new THREE.Vector3(x, y, z).project(camera);
      return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight];
    },
    stats() {
      return {
        frameP50: pct(frameTimes, 0.5),
        frameP95: pct(frameTimes, 0.95),
        workP95: pct(workTimes, 0.95),
        frames: frameTimes.length,
        nanCount,
        proxySeq,
      };
    },
    async diagnostics() {
      const d = await world.readDiagnostics();
      return { nan: d.nanDetected, maxSpeed: d.maxSpeed, vt: d.activeVtPairs, ee: d.activeEePairs };
    },
    async adapter() {
      const a = await navigator.gpu.requestAdapter();
      return a
        ? { vendor: a.info.vendor, arch: a.info.architecture, desc: a.info.description }
        : null;
    },
  };
  (window as unknown as { __spike: typeof api }).__spike = api;
}

main().catch((err: unknown) => {
  hud.textContent = `Error: ${String(err)}`;
  (window as unknown as { __spike: unknown }).__spike = { error: String(err) };
  console.error(err);
});
