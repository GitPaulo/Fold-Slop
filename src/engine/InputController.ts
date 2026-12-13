/**
 * Turns pointer, wheel and keyboard input into session commands, and draws the hand feedback
 * (hover ring, lift line, table shadow, pin markers).
 *
 * Pointer: left-drag grabs; the cursor points at a spot on the table and the held cloth hovers
 * above it at the current lift height (wheel / Q / E). Right-click on the cloth toggles a pin.
 * Keyboard: a table reticle moved with arrows / WASD; Space grabs or releases under the reticle,
 * P pins under the reticle. Global shortcuts (submit, reset, undo, camera, help) live in the UI.
 * Touch: one finger grabs and carries; a second finger sliding up or down sets the lift. Touch
 * has no right button, so the HUD offers a pin mode (the next tap pins) and lift buttons.
 *
 * Every grab is released on pointercancel, window blur and tab hide, so a lost pointer-up can
 * never leave the cloth stuck to an invisible hand.
 */
import * as THREE from 'three/webgpu';
import type { Command } from '../application/GameSession';
import type { HandleId, Vec3 } from '../application/ports';
import type { LevelBundle } from '../domain/bundle';
import {
  ASSIST_PRESETS,
  aimGrab,
  steerHand,
  type AssistSettings,
  type FoldAim,
} from '../domain/folding/assists';
import { TABLE } from '../domain/table';
import { LiftGuide } from './LiftGuide';
import type { NedoClothRuntime } from './NedoClothRuntime';
import type { Stage } from './Stage';

export const LIFT = { min: 0.01, max: 0.32, default: 0.07, wheelStep: 0.012, keyRate: 0.18 };
/** Screen pixels a second finger slides to go from the lowest to the highest lift. */
const LIFT_DRAG_PX = 220;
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
  /** The next tap or click on the cloth places (or removes) a pin instead of grabbing. */
  readonly pinMode: boolean;
}

export interface InputDeps {
  readonly stage: Stage;
  readonly runtime: NedoClothRuntime;
  readonly dispatch: (cmd: Command) => boolean;
  readonly handles: () => readonly HandleId[];
  readonly invertWheel: () => boolean;
  /** Draw the lift guide under the held cloth (a setting). */
  readonly showLiftGuide: () => boolean;
  /** The level being played, for aiming the folding assists. */
  readonly bundle: () => LevelBundle | null;
}

/** Place, don't drop: lower to this far above the stack, then let go (ms of real time at most). */
const PLACE = { clearance: 0.008, settle: 0.003, timeoutMs: 900, stack: 0.03 } as const;

/** Marker colours, matching the UI's ink and stitch accent. */
const MARK = { hover: 0xe0562b, ink: 0x1b2a4a, pin: 0xe0562b } as const;

export class InputController {
  enabled = false;
  private lift = LIFT.default;
  private holding = false;
  private hovering = false;
  private keyboardMode = false;
  private pinMode = false;
  /** The pointer carrying the cloth; other fingers must not move the hand. */
  private grabPointer: number | null = null;
  /** A second finger setting the lift by sliding up and down. */
  private liftPointer: { id: number; y: number; lift: number } | null = null;
  /** Lift change per second from held on-screen buttons (-1, 0 or 1). */
  private liftRate = 0;
  /** Last frame time (ms), so held lift follows real time even when frames are slow. */
  private lastFrameAt: number | null = null;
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
  private readonly liftGuide = new LiftGuide();
  private readonly shadow: THREE.Mesh;
  private readonly pinMarkers: THREE.Group[] = [];
  /** Folding assists (domain/folding/assists.ts) and what the current grab is aimed at. */
  private assists: AssistSettings = ASSIST_PRESETS.off;
  private aim: FoldAim | null = null;
  private placing: { y: number; until: number } | null = null;
  private readonly landing: THREE.Mesh;
  private readonly magnetZone: THREE.Mesh;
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
    this.hoverRing = new THREE.Mesh(new THREE.RingGeometry(0.0045, 0.0068, 32), ringMat);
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
    this.landing = new THREE.Mesh(
      new THREE.RingGeometry(0.014, 0.019, 40),
      new THREE.MeshBasicMaterial({
        color: 0x2f7d5b,
        transparent: true,
        opacity: 0.85,
        depthTest: false,
      }),
    );
    this.landing.rotation.x = -Math.PI / 2;
    this.landing.renderOrder = 10;
    this.landing.visible = false;
    this.magnetZone = new THREE.Mesh(
      new THREE.CircleGeometry(1, 40),
      new THREE.MeshBasicMaterial({
        color: 0x2f7d5b,
        transparent: true,
        opacity: 0.1,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.magnetZone.rotation.x = -Math.PI / 2;
    this.magnetZone.renderOrder = 9;
    this.magnetZone.visible = false;
    for (let i = 0; i < PIN_IDS.length; i++) this.pinMarkers.push(this.makePin());
    stage.scene.add(
      this.hoverRing,
      this.reticleMesh,
      this.liftGuide.group,
      this.shadow,
      this.landing,
      this.magnetZone,
      ...this.pinMarkers,
    );
    this.view = this.makeView();

    const el = stage.renderer.domElement;
    this.listen(el, 'pointerdown', (e) => this.onPointerDown(e as PointerEvent));
    this.listen(el, 'pointermove', (e) => this.onPointerMove(e as PointerEvent));
    this.listen(el, 'pointerup', (e) => this.onPointerUp(e as PointerEvent));
    this.listen(el, 'pointercancel', (e) => this.onPointerCancel(e as PointerEvent));
    this.listen(el, 'pointerleave', () => {
      this.pointerInside = false;
      stage.requestRender();
    });
    this.listen(el, 'contextmenu', (e) => e.preventDefault());
    this.listen(el, 'wheel', (e) => this.onWheel(e as WheelEvent), { passive: false });
    this.listen(window, 'keydown', (e) => this.onKeyDown(e as KeyboardEvent));
    this.listen(window, 'keyup', (e) => this.keys.delete((e as KeyboardEvent).code));
    this.listen(window, 'blur', () => this.panicRelease());
    this.listen(document, 'visibilitychange', () => {
      if (document.hidden) this.panicRelease();
    });
    this.offFrame = stage.onFrame((dt, now) => this.frame(dt, now));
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
      pinMode: this.pinMode,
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
      v.keyboard === o.keyboard &&
      v.pinMode === o.pinMode
    )
      return;
    this.view = v;
    for (const l of this.listeners) l();
  }

  // --- pointer ------------------------------------------------------------------
  private updatePointer(e: PointerEvent) {
    this.deps.stage.requestRender();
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
    // A second finger while carrying: slide it up or down to lift (pins come first in pin mode).
    if (this.holding && e.pointerId !== this.grabPointer && !this.pinMode) {
      if (e.pointerType !== 'mouse' && !this.liftPointer) {
        this.liftPointer = { id: e.pointerId, y: e.clientY, lift: this.lift };
        (e.target as Element).setPointerCapture?.(e.pointerId);
        e.preventDefault();
      }
      return;
    }
    const ray = this.rayAt(e);
    if (e.button === 2 || (e.button === 0 && this.pinMode)) {
      if (this.togglePinAtRay(ray)) this.setPinMode(false);
      return;
    }
    if (!this.holding) this.keyboardMode = false;
    this.updatePointer(e);
    if (e.button !== 0 || this.holding) return;
    const hit = this.deps.runtime.pick(this.raycaster.ray);
    if (!hit) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    this.grabPointer = e.pointerId;
    this.lift = LIFT.default;
    this.grabVertex(hit.vertex, hit.point);
    e.preventDefault();
  }

  private onPointerMove(e: PointerEvent) {
    const lp = this.liftPointer;
    if (lp && e.pointerId === lp.id) {
      this.setLift(lp.lift + ((lp.y - e.clientY) / LIFT_DRAG_PX) * (LIFT.max - LIFT.min));
      return;
    }
    // Only the finger carrying the cloth steers it.
    if (this.holding && this.grabPointer !== null && e.pointerId !== this.grabPointer) return;
    this.updatePointer(e);
    // Keep the device that grabbed the cloth in charge until it lets go.
    if (this.holding && this.keyboardMode) return;
    if (this.keyboardMode && e.movementX === 0 && e.movementY === 0) return;
    this.keyboardMode = false;
    if (this.holding) this.moveHandToRay();
  }

  private onPointerUp(e: PointerEvent) {
    if (this.liftPointer?.id === e.pointerId) {
      this.liftPointer = null;
      return;
    }
    if (this.grabPointer !== null && e.pointerId !== this.grabPointer) return;
    if (e.button === 0 && this.holding && !this.keyboardMode) this.releaseHand(true);
  }

  private onPointerCancel(e: PointerEvent) {
    if (this.liftPointer?.id === e.pointerId) {
      this.liftPointer = null;
      return;
    }
    if (this.grabPointer !== null && e.pointerId !== this.grabPointer) return;
    this.releaseHand();
  }

  /** The ray under a pointer, without moving the hand's ray (another finger may be carrying). */
  private rayAt(e: PointerEvent): THREE.Ray {
    const r = this.deps.stage.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1,
    );
    const caster = new THREE.Raycaster();
    caster.setFromCamera(ndc, this.deps.stage.camera);
    this.deps.stage.requestRender();
    return caster.ray;
  }

  /** Arm or disarm pin mode: the next tap or click on the cloth toggles a pin there. */
  setPinMode(on: boolean) {
    if (this.pinMode === on) return;
    this.pinMode = on;
    this.deps.stage.requestRender();
    this.publish();
  }

  /** Lift continuously while an on-screen button is held: 1 up, -1 down, 0 to stop. */
  setLiftRate(rate: -1 | 0 | 1) {
    this.liftRate = rate;
  }

  /** One step up or down, as two notches of the wheel: a tap on a lift button, or a key press. */
  nudgeLift(dir: -1 | 1) {
    if (!this.enabled || !this.holding) return;
    this.setLift(this.lift + dir * LIFT.wheelStep * 2);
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

  /** Turn the folding assists on or off; takes effect from the next grab. */
  setAssists(settings: AssistSettings) {
    this.assists = settings;
    this.deps.stage.requestRender();
  }

  private grabVertex(vertex: number, at: THREE.Vector3) {
    const target: Vec3 = [at.x, Math.max(at.y, TABLE.topY) + 0.01, at.z];
    this.placing = null;
    if (!this.deps.dispatch({ type: 'grab', id: 'hand', vertex, target })) return;
    this.holding = true;
    this.aim = null;
    const { marker, rails, magnet } = this.assists;
    if (marker || rails > 0 || magnet > 0) {
      const bundle = this.deps.bundle();
      const positions = this.deps.runtime.checkpoint();
      if (bundle?.targets.length && positions)
        this.aim = aimGrab(bundle.geometry, bundle.targets, positions, vertex);
    }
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
    const { at } = steerHand(this.aim, this.assists, [x, TABLE.topY + this.lift, z], TABLE.topY);
    this.deps.dispatch({ type: 'move', id: 'hand', target: at });
  }

  /**
   * Let go of the hand. `place` is a deliberate release: with the place assist on, the cloth is
   * first lowered onto whatever lies below it. Lost pointers, blur and hidden tabs let go at once.
   */
  releaseHand(place = false) {
    if (!this.holding) return;
    this.holding = false;
    this.grabPointer = null;
    this.liftPointer = null;
    // A lift button can be disabled under the finger, so its pointerup may never come.
    this.liftRate = 0;
    const aim = this.aim;
    this.aim = null;
    const hand = this.deps.runtime.handlePosition('hand');
    if (place && this.assists.place && hand) {
      // Lay it at the height of the layer it lands on. Measuring under the hand would find the
      // held cloth itself hanging there, so without an aim only look near the table.
      const below = aim
        ? TABLE.topY + aim.base
        : (this.deps.runtime.surfaceTop(hand.x, hand.z, 0.03, PLACE.stack) ?? TABLE.topY);
      const y = below + PLACE.clearance;
      if (hand.y > y + PLACE.settle) {
        this.placing = { y, until: performance.now() + PLACE.timeoutMs };
        this.deps.dispatch({ type: 'move', id: 'hand', target: [hand.x, y, hand.z] });
        this.publish();
        return;
      }
    }
    this.placing = null;
    this.deps.dispatch({ type: 'release', id: 'hand' });
    this.publish();
  }

  /** Finish a placed release once the cloth is down (or the hand is gone, or it took too long). */
  private updatePlacing() {
    const p = this.placing;
    if (!p) return;
    const hand = this.deps.handles().includes('hand')
      ? this.deps.runtime.handlePosition('hand')
      : null;
    // The hand may stop short of p.y when cloth lies higher under it (the runtime's hand floor).
    if (
      hand &&
      Math.abs(hand.y - p.y) > PLACE.settle &&
      !this.deps.runtime.handleArrived('hand') &&
      performance.now() < p.until
    )
      return;
    this.placing = null;
    if (hand) this.deps.dispatch({ type: 'release', id: 'hand' });
  }

  /** Release everything (lost focus, tab hidden, Esc). */
  panicRelease() {
    this.keys.clear();
    this.liftRate = 0;
    this.setPinMode(false);
    this.releaseHand();
    if (this.placing) {
      this.placing = null;
      this.deps.dispatch({ type: 'release', id: 'hand' });
    }
  }

  /** Sync with session changes (reset/undo/submit release handles without telling us). */
  syncHandles() {
    const hs = this.deps.handles();
    if (!hs.includes('hand')) {
      this.holding = false;
      this.grabPointer = null;
      this.liftPointer = null;
      this.liftRate = 0;
      this.aim = null;
      this.placing = null;
    }
    this.publish();
  }

  /** Remove the pin near the ray, or pin the cloth under it. False if nothing changed. */
  private togglePinAtRay(ray: THREE.Ray): boolean {
    const hs = this.deps.handles();
    const ground = this.groundPoint(ray);
    // Remove a pin near the click first.
    if (ground)
      for (const id of PIN_IDS) {
        const p = this.deps.runtime.handlePosition(id);
        if (p && hs.includes(id) && Math.hypot(p.x - ground.x, p.z - ground.z) < 0.035) {
          this.deps.dispatch({ type: 'release', id });
          this.publish();
          return true;
        }
      }
    const hit = this.deps.runtime.pick(ray);
    if (!hit) return false;
    const free = PIN_IDS.find((id) => !hs.includes(id));
    if (!free) return false;
    this.deps.dispatch({
      type: 'grab',
      id: free,
      vertex: hit.vertex,
      target: [hit.point.x, TABLE.topY, hit.point.z],
    });
    this.publish();
    return true;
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
      this.deps.stage.requestRender();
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
      this.deps.stage.requestRender();
      if (!this.keyboardMode) this.placeReticleAtPointer();
      this.keyboardMode = true;
      if (this.holding) this.releaseHand(true);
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
      this.deps.stage.requestRender();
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
  private frame(dt: number, now: number) {
    // The stage caps dt for the solver. Held lift uses real time, so a slow phone GPU running
    // at a few frames a second doesn't turn the lift buttons and Q / E into a crawl.
    const real = this.lastFrameAt === null ? dt : Math.min(0.25, (now - this.lastFrameAt) / 1000);
    this.lastFrameAt = now;
    if (this.enabled && this.holding) {
      let dir = this.liftRate;
      if (this.keys.has('KeyE')) dir += 1;
      if (this.keys.has('KeyQ')) dir -= 1;
      if (dir) this.setLift(this.lift + Math.sign(dir) * LIFT.keyRate * real);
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
        this.deps.stage.requestRender();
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
    this.updatePlacing();
    // The runtime ticks first and requests a render for motion and fresh proxy positions.
    if (this.deps.stage.needsRender) this.updateFeedback();
  }

  private updateFeedback() {
    const rt = this.deps.runtime;
    const hand = this.holding ? rt.handlePosition('hand') : null;
    // Hover ring: where a grab would land.
    let hoverPoint: THREE.Vector3 | null = null;
    let hoverVertex: number | null = null;
    if (this.enabled && !hand && !this.deps.stage.orbiting) {
      const ray = this.keyboardMode
        ? this.reticleRay()
        : this.pointerInside
          ? this.raycaster.ray
          : null;
      const hit = ray ? rt.pick(ray) : null;
      if (hit) hoverPoint = hit.point;
      hoverVertex = hit ? hit.vertex : null;
    }
    // Tint the patch a grab would take (or the hand holds), deeper for more layers.
    rt.previewGrab(hoverVertex);
    const hovering = hoverPoint !== null;
    this.hoverRing.visible = hovering;
    if (hoverPoint) this.hoverRing.position.set(hoverPoint.x, hoverPoint.y + 0.003, hoverPoint.z);
    if (hovering !== this.hovering) {
      this.hovering = hovering;
      this.publish();
    }
    this.reticleMesh.visible = this.enabled && this.keyboardMode;
    this.reticleMesh.position.set(this.reticle.x, TABLE.topY + 0.002, this.reticle.z);
    // Lift guide and shadow under the hand, down to the cloth lying there (or the table).
    const footY = hand ? (rt.handFloor('hand') ?? TABLE.topY) : TABLE.topY;
    const { stage } = this.deps;
    const guide = this.deps.showLiftGuide() ? hand : null;
    this.liftGuide.update(guide, footY, stage.camera, stage.renderer.domElement.clientHeight);
    this.shadow.visible = !!hand;
    if (hand) {
      this.shadow.position.set(hand.x, footY + 0.0015, hand.z);
      const s = 1 + (hand.y - footY) * 4;
      this.shadow.scale.setScalar(s);
      (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.22 / s;
    }
    // Landing marker: where the held point belongs, and the magnet's reach around it.
    const aim = hand && this.assists.marker ? this.aim : null;
    this.landing.visible = !!aim;
    this.magnetZone.visible = !!aim && this.assists.magnet > 0;
    if (aim) {
      const y = TABLE.topY + aim.base + 0.003;
      this.landing.position.set(aim.target[0], y, aim.target[1]);
      this.magnetZone.position.set(aim.target[0], y - 0.0005, aim.target[1]);
      this.magnetZone.scale.setScalar(Math.max(1e-4, this.assists.magnet));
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
    this.liftGuide.dispose();
    for (const o of [
      this.hoverRing,
      this.reticleMesh,
      this.shadow,
      this.landing,
      this.magnetZone,
    ]) {
      o.removeFromParent();
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
    for (const pin of this.pinMarkers) pin.removeFromParent();
    for (const part of this.pinParts) part.dispose();
    this.listeners.clear();
  }
}
