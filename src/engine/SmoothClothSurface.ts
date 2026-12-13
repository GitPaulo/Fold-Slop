/**
 * Draws the cloth as a smooth, finely tessellated surface instead of the solver's coarse sheet.
 *
 * The refined mesh (domain/garment/subdivision.ts) holds no positions of its own: its vertex shader
 * reads the solver's live coarse positions from a storage buffer and applies each vertex's Loop
 * limit stencil, giving the position and, from two limit tangents, a smooth normal. The coarse
 * positions are copied GPU to GPU once per simulated frame, so nothing is read back.
 *
 * If the renderer can't give us that storage buffer (an unexpected backend), `attach` returns
 * false and the runtime keeps drawing the coarse sheet as before.
 */
import * as THREE from 'three/webgpu';
import { Fn, Loop, attribute, cross, normalLocal, normalize, storage, uint, vec3 } from 'three/tsl';
import type { GarmentGeometry } from '../domain/garment/mesh';
import {
  buildRenderSurface,
  evaluateRenderSurface,
  spreadToSurface,
  type RenderSurface,
} from '../domain/garment/subdivision';

/** Subdivision rounds: 2 turns the ~2 cm solver edges into ~5 mm render edges (16× triangles). */
const LEVELS = 2;

/** Render surfaces by garment geometry: stencils only depend on the pattern. */
const cache = new WeakMap<GarmentGeometry, RenderSurface>();

interface BackendLike {
  get(o: object): { buffer?: GPUBuffer } | undefined;
  createStorageAttribute?(a: THREE.BufferAttribute): void;
}

/** The GPUBuffer three.js uses for a storage attribute, created now if it isn't yet. */
function storageBuffer(renderer: THREE.WebGPURenderer, attr: THREE.BufferAttribute) {
  const backend = (renderer as unknown as { backend?: BackendLike }).backend;
  if (!backend || typeof backend.get !== 'function') return null;
  try {
    if (!backend.get(attr)?.buffer) backend.createStorageAttribute?.(attr);
    return backend.get(attr)?.buffer ?? null;
  } catch {
    return null;
  }
}

export class SmoothClothSurface {
  readonly mesh: THREE.Mesh;
  private surface: RenderSurface | null = null;
  private coarse: THREE.StorageBufferAttribute | null = null;
  private coarseBuffer: GPUBuffer | null = null;
  private tintAttr: THREE.BufferAttribute | null = null;

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly device: GPUDevice,
    private readonly material: THREE.MeshStandardNodeMaterial,
  ) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // The geometry's own positions are placeholders; the shader places every vertex.
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /**
   * Build the refined mesh for `geometry`, starting at coarse `positions`. Returns false when the
   * GPU path is unavailable (the caller then draws the coarse sheet).
   */
  attach(geometry: GarmentGeometry, positions: Float32Array): boolean {
    this.detach();
    // A vertex shader may only read storage buffers where the device allows it (core WebGPU does).
    const limit = (
      this.device.limits as GPUSupportedLimits & { maxStorageBuffersInVertexStage?: number }
    ).maxStorageBuffersInVertexStage;
    if (limit !== undefined && limit < 2) return false;

    let s = cache.get(geometry);
    if (!s) {
      s = buildRenderSurface(geometry, LEVELS);
      cache.set(geometry, s);
    }
    const coarse = new THREE.StorageBufferAttribute(new Float32Array(positions), 1);
    const buffer = storageBuffer(this.renderer, coarse);
    if (!buffer) return false;
    const stencils = new THREE.StorageBufferAttribute(s.entries, 4);

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(evaluateRenderSurface(s, positions), 3));
    const normals = new Float32Array(s.vertexCount * 3);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    // UVs through the same stencils as the drawn position (UVs are affine in the flat pattern),
    // so at rest every texel sits exactly where the coarse sheet put it. Midpoint UVs on smoothed
    // positions shifted the texture by a millimetre or two and made straight trim lines wiggle.
    const coarseUv = new Float32Array(geometry.vertexCount * 3);
    for (let v = 0; v < geometry.vertexCount; v++) {
      coarseUv[v * 3] = geometry.uvs[v * 2]!;
      coarseUv[v * 3 + 2] = geometry.uvs[v * 2 + 1]!;
    }
    const limitUv = evaluateRenderSurface(s, coarseUv);
    const uvs = new Float32Array(s.vertexCount * 2);
    for (let v = 0; v < s.vertexCount; v++) {
      uvs[v * 2] = limitUv[v * 3]!;
      uvs[v * 2 + 1] = limitUv[v * 3 + 2]!;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setAttribute('stencil', new THREE.BufferAttribute(s.ranges, 2));
    this.tintAttr = new THREE.BufferAttribute(new Float32Array(s.vertexCount), 1);
    g.setAttribute('grabTint', this.tintAttr);
    g.setIndex(new THREE.BufferAttribute(s.triangles, 1));
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;

    const coarseNode = storage(coarse, 'float', coarse.count).toReadOnly();
    const stencilNode = storage(stencils, 'vec4', stencils.count).toReadOnly();
    const range = attribute<'vec2'>('stencil', 'vec2');
    this.material.positionNode = Fn(() => {
      const p = vec3(0).toVar();
      const ta = vec3(0).toVar();
      const tb = vec3(0).toVar();
      const first = uint(range.x);
      Loop(
        { start: first, end: first.add(uint(range.y)), type: 'uint', condition: '<' },
        ({ i }) => {
          const e = stencilNode.element(i);
          const k = uint(e.x).mul(3);
          const q = vec3(
            coarseNode.element(k),
            coarseNode.element(k.add(1)),
            coarseNode.element(k.add(2)),
          );
          p.addAssign(q.mul(e.y));
          ta.addAssign(q.mul(e.z));
          tb.addAssign(q.mul(e.w));
        },
      );
      normalLocal.assign(normalize(cross(ta, tb)));
      return p;
    })();
    this.material.needsUpdate = true;

    this.surface = s;
    this.coarse = coarse;
    this.coarseBuffer = buffer;
    this.mesh.visible = true;
    return true;
  }

  /** Copy the solver's coarse positions (packed float32x3) into the surface's input buffer. */
  copyFrom(source: { buffer: GPUBuffer; byteOffset: number; byteLength: number }) {
    if (!this.coarseBuffer || !this.coarse) return;
    const bytes = Math.min(source.byteLength, this.coarse.array.byteLength);
    const encoder = this.device.createCommandEncoder({ label: 'fold-slop-smooth-cloth' });
    encoder.copyBufferToBuffer(source.buffer, source.byteOffset, this.coarseBuffer, 0, bytes);
    this.device.queue.submit([encoder.finish()]);
  }

  /** Spread the coarse per-vertex grab tint over the refined mesh. */
  setTint(coarseTint: Float32Array) {
    if (!this.surface || !this.tintAttr) return;
    spreadToSurface(this.surface, coarseTint, 1, this.tintAttr.array as Float32Array);
    this.tintAttr.needsUpdate = true;
  }

  detach() {
    this.mesh.visible = false;
    this.material.positionNode = null;
    this.material.needsUpdate = true;
    this.coarse = null;
    this.coarseBuffer = null;
    this.surface = null;
    this.tintAttr = null;
  }

  dispose() {
    this.detach();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
  }
}
