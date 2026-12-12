/**
 * Turns pointer, wheel and keyboard input into session commands, and draws the hand feedback
 * (hover ring, lift line, table shadow, pin markers).
 *
 * Pointer: left-drag grabs; the cursor points at a spot on the table and the held cloth hovers
 * above it at the current lift height (wheel / Q / E). Right-click on the cloth toggles a pin.
 * Keyboard: a table reticle moved with arrows / WASD; Space grabs or releases under the reticle,
 * P pins under the reticle. Global shortcuts (submit, reset, undo, camera, help) live in the UI.
 *
 * Every grab is released on pointercancel, window blur and tab hide, so a lost pointer-up can
 * never leave the cloth stuck to an invisible hand.
 */
import * as THREE from 'three/webgpu';
import type { Command } from '../application/GameSession';
import type { HandleId, Vec3 } from '../application/ports';
import { TABLE } from '../domain/table';
import type { NedoClothRuntime } from './NedoClothRuntime';
import type { Stage } from './Stage';

export const LIFT = { min: 0.01, max: 0.32, default: 0.07, wheelStep: 0.012, keyRate: 0.18 };
const RETICLE_SPEED = 0.35;
const PIN_IDS: readonly HandleId[] = ['pin-0', 'pin-1'];
/** Pin marker size (m): needle length above the cloth and head radius. */
const PIN = { length: 0.022, head: 0.0055 } as const;

export interface HandView {
  readonly holding: boolean;
  readonly hovering: boolean;
  readonly lift: number;
  readonly pins: number;
  readonly keyboard: boolean;
}

export interface InputDeps {
  readonly stage: Stage;
  readonly runtime: NedoClothRuntime;
  readonly dispatch: (cmd: Command) => boolean;
  readonly handles: () => readonly HandleId[];
  readonly invertWheel: () => boolean;
}

/** Marker colours, matching the UI's ink and stitch accent. */
const MARK = { hover: 0xe0562b, ink: 0x1b2a4a, pin: 0xe0562b } as const;

export class InputController {
  enabled = false;
  private lift = LIFT.default;
  private holding = false;
  private hovering = false;
  private keyboardMode = false;
  private readonly pointer = new THREE.Vector2();
  private pointerInside = false;
  private readonly ground = new THREE.Vector3();
  private readonly reticle = new THREE.Vector3(TABLE.zone.x, TABLE.topY, TABLE.zone.z + 0.1);
  private readonly keys = new Set<string>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly listeners = new Set<() => void>();
  private view: HandView;
  private readonly offFrame: () => void;
  private readonly cleanup: (() => void)[] = [];

  private readonly hoverRing: THREE.Mesh;
  private readonly reticleMesh: THREE.Mesh;
  private readonly liftLine: THREE.Line;
  private readonly shadow: THREE.Mesh;
  private readonly pinMarkers: THREE.Group[] = [];
  /** Shared pin geometry and materials, disposed once. */
  private readonly pinParts: { dispose(): void }[] = [];

  constructor(private readonly deps: InputDeps) {
    const { stage } = deps;
    const ringMat = new THREE.MeshBasicMaterial({
      color: MARK.hover,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    this.hoverRing = new THREE.Mesh(new THREE.RingGeometry(0.012, 0.017, 32), ringMat);
    this.hoverRing.rotation.x = -Math.PI / 2;
    this.hoverRing.renderOrder = 10;
    this.hoverRing.visible = false;
    this.reticleMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.016, 0.021, 4, 1, Math.PI / 4),
      new THREE.MeshBasicMaterial({
        color: MARK.ink,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
      }),
    );
    this.reticleMesh.rotation.x = -Math.PI / 2;
    this.reticleMesh.renderOrder = 10;
    this.reticleMesh.visible = false;
    const lineGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    this.liftLine = new THREE.Line(
      lineGeom,
      new THREE.LineBasicMaterial({ color: MARK.ink, transparent: true, opacity: 0.55 }),
    );
    this.liftLine.visible = false;
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.02, 32),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
      }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.visible = false;
    for (let i = 0; i < PIN_IDS.length; i++) this.pinMarkers.push(this.makePin());
    stage.scene.add(
      this.hoverRing,
      this.reticleMesh,
      this.liftLine,
      this.shadow,
      ...this.pinMarkers,
    );
    this.view = this.makeView();

    const el = stage.renderer.domElement;
    this.listen(el, 'pointerdown', (e) => this.onPointerDown(e as PointerEvent));
    this.listen(el, 'pointermove', (e) => this.onPointerMove(e as PointerEvent));
    this.listen(el, 'pointerup', (e) => this.onPointerUp(e as PointerEvent));
    this.listen(el, 'pointercancel', () => this.releaseHand());
    this.listen(el, 'pointerleave', () => {
      this.pointerInside = false;
    });
    this.listen(el, 'contextmenu', (e) => e.preventDefault());
    this.listen(el, 'wheel', (e) => this.onWheel(e as WheelEvent), { passive: false });
    this.listen(window, 'keydown', (e) => this.onKeyDown(e as KeyboardEvent));
    this.listen(window, 'keyup', (e) => this.keys.delete((e as KeyboardEvent).code));
    this.listen(window, 'blur', () => this.panicRelease());
    this.listen(document, 'visibilitychange', () => {
      if (document.hidden) this.panicRelease();
    });
    this.offFrame = stage.onFrame((dt) => this.frame(dt));
  }

  /**
   * A sewing pin stuck into the top of the cloth: a round head on a short steel needle, leaning
   * slightly. A faint copy drawn without depth testing keeps it readable under a layer laid
   * over it, and a ring marks the exact spot held.
   */
  private makePin(): THREE.Group {
    if (this.pinParts.length === 0) {
      const needle = new THREE.CylinderGeometry(0.0006, 0.0003, PIN.length, 8).translate(
        0,
        PIN.length / 2,
        0,
      );
      const head = new THREE.SphereGeometry(PIN.head, 20, 14).translate(0, PIN.length, 0);
      const ring = new THREE.RingGeometry(0.006, 0.0085, 24).rotateX(-Math.PI / 2);
      const steel = new THREE.MeshStandardMaterial({
        color: 0xc3c8cf,
        metalness: 0.8,
        roughness: 0.3,
      });
      const bead = new THREE.MeshStandardMaterial({ color: MARK.pin, roughness: 0.35 });
      const ghost = new THREE.MeshBasicMaterial({
        color: MARK.pin,
        transparent: true,
        opacity: 0.4,
        depthTest: false,
        depthWrite: false,
      });
      const spot = new THREE.MeshBasicMaterial({
        color: MARK.ink,
        transparent: true,
        opacity: 0.75,
        depthTest: false,
        depthWrite: false,
      });
      this.pinParts.push(needle, head, ring, steel, bead, ghost, spot);
    }
    const [needle, head, ring, steel, bead, ghost, spot] = this.pinParts as [
      THREE.BufferGeometry,
      THREE.BufferGeometry,
      THREE.BufferGeometry,
      THREE.Material,
      THREE.Material,
      THREE.Material,
      THREE.Material,
    ];
    const pin = new THREE.Group();
    const lean = new THREE.Group();
    lean.rotation.set(-0.25, 0, -0.3); // toward the camera and to the right, like a real pin
    const solidNeedle = new THREE.Mesh(needle, steel);
    const solidHead = new THREE.Mesh(head, bead);
    solidHead.castShadow = solidNeedle.castShadow = true;
    const ghostHead = new THREE.Mesh(head, ghost);
    const ghostNeedle = new THREE.Mesh(needle, ghost);
    ghostHead.renderOrder = ghostNeedle.renderOrder = 11;
    lean.add(solidNeedle, solidHead, ghostNeedle, ghostHead);
    const mark = new THREE.Mesh(ring, spot);
    mark.renderOrder = 10;
    pin.add(lean, mark);
    pin.visible = false;
    return pin;
  }

  private listen(
    target: EventTarget,
    type: string,
    fn: (e: Event) => void,
    opts?: AddEventListenerOptions,
  ) {
    target.addEventListener(type, fn, opts);
    this.cleanup.push(() => target.removeEventListener(type, fn, opts));
  }

  // --- observation (useSyncExternalStore) -----------------------------------------
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getView = (): HandView => this.view;

  private makeView(): HandView {
    return {
      holding: this.holding,
      hovering: this.hovering,
      lift: this.lift,
      pins: this.deps.handles().filter((h) => h !== 'hand').length,
      keyboard: this.keyboardMode,
    };
  }

  private publish() {
    const v = this.makeView();
    const o = this.view;
    if (
      v.holding === o.holding &&
      v.hovering === o.hovering &&
      Math.abs(v.lift - o.lift) < 1e-4 &&
      v.pins === o.pins &&
      v.keyboard === o.keyboard
    )
      return;
    this.view = v;
    for (const l of this.listeners) l();
  }

  // --- pointer ------------------------------------------------------------------
  private updatePointer(e: PointerEvent) {
    const r = this.deps.stage.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1,
    );
    this.pointerInside = true;
    this.raycaster.setFromCamera(this.pointer, this.deps.stage.camera);
  }

  private groundPoint(ray: THREE.Ray, y = TABLE.topY): THREE.Vector3 | null {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y);
    return ray.intersectPlane(plane, this.ground);
  }

  private onPointerDown(e: PointerEvent) {
    if (!this.enabled || this.deps.stage.orbiting) return;
    if (!this.holding) this.keyboardMode = false;
    this.updatePointer(e);
    if (e.button === 2) {
      this.togglePinAtRay(this.raycaster.ray);
      return;
    }
    if (e.button !== 0 || this.holding) return;
    const hit = this.deps.runtime.pick(this.raycaster.ray);
    if (!hit) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    this.lift = LIFT.default;
    this.grabVertex(hit.vertex, hit.point);
    e.preventDefault();
  }

  private onPointerMove(e: PointerEvent) {
    this.updatePointer(e);
    // Keep the device that grabbed the cloth in charge until it lets go.
    if (this.holding && this.keyboardMode) return;
    if (this.keyboardMode && e.movementX === 0 && e.movementY === 0) return;
    this.keyboardMode = false;
    if (this.holding) this.moveHandToRay();
  }

  private onPointerUp(e: PointerEvent) {
    if (e.button === 0 && this.holding && !this.keyboardMode) this.releaseHand();
  }

  private onWheel(e: WheelEvent) {
    if (!this.enabled || this.deps.stage.orbiting) return;
    if (!this.holding) return; // let the page scroll / orbit zoom otherwise
    e.preventDefault();
    const dir = (e.deltaY < 0 ? 1 : -1) * (this.deps.invertWheel() ? -1 : 1);
    this.setLift(this.lift + dir * LIFT.wheelStep);
  }

  private setLift(v: number) {
    this.lift = THREE.MathUtils.clamp(v, LIFT.min, LIFT.max);
    if (this.holding) {
      if (this.keyboardMode) this.moveHandTo(this.reticle);
      else this.moveHandToRay();
    }
    this.publish();
  }

  private grabVertex(vertex: number, at: THREE.Vector3) {
    const target: Vec3 = [at.x, Math.max(at.y, TABLE.topY) + 0.01, at.z];
    if (!this.deps.dispatch({ type: 'grab', id: 'hand', vertex, target })) return;
    this.holding = true;
    this.publish();
    if (this.keyboardMode) this.moveHandTo(this.reticle);
    else this.moveHandToRay();
  }

  private moveHandToRay() {
    const g = this.groundPoint(this.raycaster.ray);
    if (g) this.moveHandTo(g);
  }

  private moveHandTo(ground: THREE.Vector3) {
    const x = THREE.MathUtils.clamp(ground.x, TABLE.minX - 0.15, TABLE.maxX + 0.15);
    const z = THREE.MathUtils.clamp(ground.z, TABLE.minZ - 0.15, TABLE.maxZ + 0.15);
    this.deps.dispatch({ type: 'move', id: 'hand', target: [x, TABLE.topY + this.lift, z] });
  }

  releaseHand() {
    if (!this.holding) return;
    this.holding = false;
    this.deps.dispatch({ type: 'release', id: 'hand' });
    this.publish();
  }

  /** Release everything (lost focus, tab hidden, Esc). */
  panicRelease() {
    this.keys.clear();
    this.releaseHand();
  }

  /** Sync with session changes (reset/undo/submit release handles without telling us). */
  syncHandles() {
    const hs = this.deps.handles();
    if (this.holding && !hs.includes('hand')) this.holding = false;
    this.publish();
  }

  private togglePinAtRay(ray: THREE.Ray) {
    const hs = this.deps.handles();
    const ground = this.groundPoint(ray);
    // Remove a pin near the click first.
    if (ground)
      for (const id of PIN_IDS) {
        const p = this.deps.runtime.handlePosition(id);
        if (p && hs.includes(id) && Math.hypot(p.x - ground.x, p.z - ground.z) < 0.035) {
          this.deps.dispatch({ type: 'release', id });
          this.publish();
          return;
        }
      }
    const hit = this.deps.runtime.pick(ray);
    if (!hit) return;
    const free = PIN_IDS.find((id) => !hs.includes(id));
    if (!free) return;
    this.deps.dispatch({
      type: 'grab',
      id: free,
      vertex: hit.vertex,
      target: [hit.point.x, TABLE.topY, hit.point.z],
    });
    this.publish();
  }

  // --- keyboard -----------------------------------------------------------------
  private onKeyDown(e: KeyboardEvent) {
    if (!this.enabled || this.deps.stage.orbiting || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && t !== document.body && t !== this.deps.stage.renderer.domElement) {
      // Don't steal keys from buttons, inputs and dialogs.
      if (t.closest('input, textarea, select, [role="dialog"], button, a, [role="slider"]')) return;
    }
    const code = e.code;
    const moveKeys = [
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
    ];
    // Lift is shared. In particular Q/E must not steal a mouse grab or move it to the reticle.
    if (code === 'KeyQ' || code === 'KeyE') {
      this.keys.add(code);
      e.preventDefault();
      return;
    }
    if (moveKeys.includes(code)) {
      if (this.holding && !this.keyboardMode) return;
      if (!this.keyboardMode && !this.holding) this.placeReticleAtPointer();
      this.keyboardMode = true;
      this.keys.add(code);
      e.preventDefault();
      this.publish();
      return;
    }
    if (code === 'Space') {
      e.preventDefault();
      if (e.repeat || (this.holding && !this.keyboardMode)) return;
      if (!this.keyboardMode) this.placeReticleAtPointer();
      this.keyboardMode = true;
      if (this.holding) this.releaseHand();
      else {
        const hit = this.deps.runtime.pick(this.reticleRay());
        if (hit) {
          this.lift = LIFT.default;
          this.grabVertex(hit.vertex, hit.point);
        }
      }
      return;
    }
    if (code === 'KeyP') {
      e.preventDefault();
      if (e.repeat) return;
      if (this.holding && !this.keyboardMode) {
        this.togglePinAtRay(this.raycaster.ray);
        return;
      }
      if (!this.keyboardMode) this.placeReticleAtPointer();
      this.keyboardMode = true;
      this.togglePinAtRay(this.reticleRay());
    }
  }

  private placeReticleAtPointer() {
    if (this.pointerInside) {
      const g = this.groundPoint(this.raycaster.ray);
      if (g) this.reticle.set(g.x, TABLE.topY, g.z);
    }
  }

  private reticleRay(): THREE.Ray {
    return new THREE.Ray(
      new THREE.Vector3(this.reticle.x, TABLE.topY + 1, this.reticle.z),
      new THREE.Vector3(0, -1, 0),
    );
  }

  // --- per frame ----------------------------------------------------------------
  private frame(dt: number) {
    if (this.enabled && this.holding) {
      if (this.keys.has('KeyE')) this.setLift(this.lift + LIFT.keyRate * dt);
      if (this.keys.has('KeyQ')) this.setLift(this.lift - LIFT.keyRate * dt);
    }
    if (this.enabled && this.keyboardMode) {
      let mx = 0;
      let mz = 0;
      const k = this.keys;
      if (k.has('ArrowLeft') || k.has('KeyA')) mx -= 1;
      if (k.has('ArrowRight') || k.has('KeyD')) mx += 1;
      if (k.has('ArrowUp') || k.has('KeyW')) mz -= 1;
      if (k.has('ArrowDown') || k.has('KeyS')) mz += 1;
      if (mx || mz) {
        const l = Math.hypot(mx, mz);
        this.reticle.x = THREE.MathUtils.clamp(
          this.reticle.x + (mx / l) * RETICLE_SPEED * dt,
          TABLE.minX,
          TABLE.maxX,
        );
        this.reticle.z = THREE.MathUtils.clamp(
          this.reticle.z + (mz / l) * RETICLE_SPEED * dt,
          TABLE.minZ,
          TABLE.maxZ,
        );
        if (this.holding) this.moveHandTo(this.reticle);
      }
    }
    this.updateFeedback();
  }

  private updateFeedback() {
    const rt = this.deps.runtime;
    const hand = this.holding ? rt.handlePosition('hand') : null;
    // Hover ring: where a grab would land.
    let hoverPoint: THREE.Vector3 | null = null;
    if (this.enabled && !hand && !this.deps.stage.orbiting) {
      const ray = this.keyboardMode
        ? this.reticleRay()
        : this.pointerInside
          ? this.raycaster.ray
          : null;
      const hit = ray ? rt.pick(ray) : null;
      if (hit) hoverPoint = hit.point;
    }
    const hovering = hoverPoint !== null;
    this.hoverRing.visible = hovering;
    if (hoverPoint) this.hoverRing.position.set(hoverPoint.x, hoverPoint.y + 0.003, hoverPoint.z);
    if (hovering !== this.hovering) {
      this.hovering = hovering;
      this.publish();
    }
    this.reticleMesh.visible = this.enabled && this.keyboardMode;
    this.reticleMesh.position.set(this.reticle.x, TABLE.topY + 0.002, this.reticle.z);
    // Lift line and shadow under the hand.
    this.liftLine.visible = !!hand;
    this.shadow.visible = !!hand;
    if (hand) {
      const pos = this.liftLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      pos.setXYZ(0, hand.x, hand.y, hand.z);
      pos.setXYZ(1, hand.x, TABLE.topY + 0.001, hand.z);
      pos.needsUpdate = true;
      this.shadow.position.set(hand.x, TABLE.topY + 0.0012, hand.z);
      const s = 1 + (hand.y - TABLE.topY) * 4;
      this.shadow.scale.setScalar(s);
      (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.22 / s;
    }
    const hs = this.deps.handles();
    PIN_IDS.forEach((id, i) => {
      const p = hs.includes(id) ? rt.handlePosition(id) : null;
      const m = this.pinMarkers[i]!;
      m.visible = !!p;
      // Stand the pin in the top of whatever is stacked at the pinned spot.
      if (p) m.position.set(p.x, (rt.surfaceTop(p.x, p.z, 0.012) ?? p.y) + 0.0008, p.z);
    });
  }

  dispose() {
    this.offFrame();
    for (const c of this.cleanup) c();
    for (const o of [this.hoverRing, this.reticleMesh, this.liftLine, this.shadow]) {
      o.removeFromParent();
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
    for (const pin of this.pinMarkers) pin.removeFromParent();
    for (const part of this.pinParts) part.dispose();
    this.listeners.clear();
  }
}
