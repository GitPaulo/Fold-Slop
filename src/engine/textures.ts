/**
 * Procedural textures drawn on canvases: fabric albedo with the garment's decor (hem, seams,
 * trims, prints, buttons), tileable per-fabric yarn maps (normal + detail), and the wooden table
 * top. Nothing to license.
 *
 * Every fabric map tiles over the unit square and is laid on the cloth at `WEAVE_REPEAT_M`.
 * The detail map packs R = shade (× DETAIL_SHADE_MAX), G = lift toward the fabric's weft colour,
 * B = roughness.
 */
import * as THREE from 'three/webgpu';
import type { GarmentGeometry } from '../domain/garment/mesh';
import type { FabricPreset, FabricPresetId, GarmentManifest } from '../domain/garment/schema';

type Colour = GarmentManifest['colours'][number];
type Pt = readonly [number, number];

/** `high` draws 2048 px albedo and 512 px yarn maps with sheen; `low` halves both, no sheen. */
export type TextureQuality = 'low' | 'high';

/** Physical size of one tile of the fabric maps on the cloth (metres). */
export const WEAVE_REPEAT_M = 0.08;
/** The detail map's red channel stores shade / DETAIL_SHADE_MAX so it can brighten a little. */
export const DETAIL_SHADE_MAX = 1.275;

/** How each fabric is lit on top of its maps. */
export interface FabricLook {
  /** Normal map gradient strength at 512 px. */
  readonly bump: number;
  readonly normalScale: number;
  /** Sheen intensity (0 = none) and its roughness. */
  readonly sheen: number;
  readonly sheenRoughness: number;
  /** Colour the detail map's lift channel mixes toward (denim's undyed weft). */
  readonly lift: string;
}

export const FABRIC_LOOK: Readonly<Record<FabricPresetId, FabricLook>> = {
  cotton: { bump: 2.2, normalScale: 1, sheen: 0.35, sheenRoughness: 0.6, lift: '#ffffff' },
  jersey: { bump: 2.2, normalScale: 0.8, sheen: 0.45, sheenRoughness: 0.5, lift: '#ffffff' },
  knit: { bump: 3.0, normalScale: 1, sheen: 0.7, sheenRoughness: 0.4, lift: '#ffffff' },
  denim: { bump: 2.6, normalScale: 1, sheen: 0.15, sheenRoughness: 0.7, lift: '#ece6d6' },
  terry: { bump: 5.0, normalScale: 1.2, sheen: 0.55, sheenRoughness: 0.5, lift: '#ffffff' },
  fleece: { bump: 3.2, normalScale: 1, sheen: 0.9, sheenRoughness: 0.35, lift: '#ffffff' },
  silk: { bump: 0.9, normalScale: 0.8, sheen: 0.35, sheenRoughness: 0.25, lift: '#ffffff' },
};

function shade(hex: string, f: number): string {
  const c = new THREE.Color(hex);
  c.multiplyScalar(f);
  return `#${c.getHexString()}`;
}

// ---------- tileable noise ----------

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const wrap = (i: number, p: number) => ((i % p) + p) % p;

function hash(x: number, y: number, s: number): number {
  let h =
    Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(s | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Value noise with px × py cells across the unit square; tiles when both are integers. */
function vn(u: number, v: number, px: number, py: number, s: number): number {
  const x = u * px;
  const y = v * py;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const x0 = wrap(ix, px);
  const x1 = wrap(ix + 1, px);
  const y0 = wrap(iy, py);
  const y1 = wrap(iy + 1, py);
  const a = hash(x0, y0, s);
  const b = hash(x1, y0, s);
  const c = hash(x0, y1, s);
  const d = hash(x1, y1, s);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function fbm(u: number, v: number, p: number, octaves: number, s: number): number {
  let t = 0;
  let a = 0.5;
  let n = 0;
  for (let i = 0; i < octaves; i++) {
    t += a * vn(u, v, p, p, s + i * 31);
    n += a;
    a *= 0.5;
    p *= 2;
  }
  return t / n;
}

/** Rounded yarn cross-section: t across the yarn (0..1), w its relative thickness. */
function yarn(t: number, w = 1): number {
  const d = (2 * t - 1) / w;
  const e = 1 - d * d;
  return e > 0 ? Math.pow(e, 0.45) : 0;
}

// ---------- per-fabric yarn models ----------

/** One texel of a fabric: height, shade, lift (toward weft colour), roughness. */
interface Texel {
  h: number;
  s: number;
  l: number;
  r: number;
}
type Weave = (u: number, v: number, o: Texel) => void;

/** Stockinette: columns of V stitches. C columns, R rows per tile. */
function knitWeave(
  C: number,
  R: number,
  fuzz: number,
  heather: number,
  rough: number,
  contrast: number,
  seed: number,
): Weave {
  const a = (2 * C) / R;
  const len = Math.hypot(0.55, a);
  const d0 = 0.55 / len;
  const d1 = a / len;
  const L = len * 0.5 * 1.22;
  const rr = 0.42;
  return (u, v, o) => {
    const x = u * C;
    const y = v * R;
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    const fx = x - cx;
    const fy = y - cy;
    // Mirror the right half of each stitch: the two legs of a V.
    const lx = fx < 0.5 ? fx * 2 : (1 - fx) * 2;
    const ly = fy * a;
    let h = 0;
    let al = 0;
    let ac = 0;
    let row = cy;
    for (let k = -1; k <= 1; k++) {
      const px = lx - 0.5;
      const py = ly - a / 2 - k * a;
      const t = px * d0 + py * d1;
      const s = -px * d1 + py * d0;
      const e = 1 - (t / L) ** 2 - (s / rr) ** 2;
      if (e > 0) {
        const hk = Math.sqrt(e);
        if (hk > h) {
          h = hk;
          al = t / L;
          ac = s / rr;
          row = cy + k;
        }
      }
    }
    h += 0.08 * Math.sin(2 * Math.PI * (al * 2.2 + ac * 0.9)) * h; // ply twist
    h *= 0.55 + 0.45 * sstep(0, 0.22, lx); // groove between stitch columns
    const sv = hash(wrap(cx, C), wrap(row, R), seed);
    if (fuzz > 0) {
      const f = fbm(u, v, C * 6, 3, seed + 3);
      h = Math.max(h, fuzz * (f - 0.25));
      h += (f - 0.5) * fuzz * 0.15;
    }
    const hv = heather
      ? (vn(u, v, 256, 256, seed + 5) - 0.5) * heather +
        (vn(u, v, 64, 128, seed + 6) - 0.5) * heather * 0.6
      : 0;
    o.h = h;
    o.s = 1 - contrast + contrast * 1.05 * h + (sv - 0.5) * 0.07 + hv;
    o.l = 0;
    o.r = rough - 0.05 * h;
  };
}

const WEAVES: Readonly<Record<FabricPresetId, Weave>> = {
  /** Plain weave: round yarns over and under, slubs along each thread, fuzz in the gaps. */
  cotton(u, v, o) {
    const N = 40;
    const x = u * N;
    const y = v * N;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sw = 0.8 + 0.16 * vn(0, v, 1, 5, ix + 11);
    const sf = 0.8 + 0.16 * vn(u, 0, 5, 1, iy + 57);
    const lw = Math.cos(Math.PI * (y - 0.5 - ix));
    const lf = -Math.cos(Math.PI * (x - 0.5 - iy));
    const hw = yarn(fx, sw) * (0.66 + 0.34 * (lw * 0.5 + 0.5));
    const hf = yarn(fy, sf) * (0.66 + 0.34 * (lf * 0.5 + 0.5));
    const warp = hw >= hf;
    let h = warp ? hw : hf;
    h +=
      0.06 *
      h *
      (warp
        ? Math.sin(2 * Math.PI * (y * 2.6 + fx * 0.9))
        : Math.sin(2 * Math.PI * (x * 2.6 + fy * 0.9)));
    const fz = fbm(u, v, 64, 3, 5);
    h = Math.max(h, (fz - 0.4) * 0.5);
    const tv = warp ? hash(ix, 3, 9) : hash(iy, 4, 9);
    o.h = h;
    o.s = 0.8 + 0.22 * h + (tv - 0.5) * 0.07 + (fz - 0.5) * 0.06;
    o.l = 0;
    o.r = 0.88 - 0.1 * h;
  },
  /** 3/1 twill: dyed warp floats over three, undyed weft shows on the diagonal. */
  denim(u, v, o) {
    const N = 56;
    const x = u * N;
    const y = v * N;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const warpOnTop = (i: number, j: number) => wrap(i + j, 4) !== 0;
    if (warpOnTop(ix, iy)) {
      const up = !warpOnTop(ix, iy - 1);
      const dn = !warpOnTop(ix, iy + 1);
      const along =
        1 - (up ? 0.5 * (1 - sstep(0, 0.6, fy)) : 0) - (dn ? 0.5 * sstep(0.4, 1, fy) : 0);
      const p = yarn(fx, 0.82 + 0.14 * vn(0, v, 1, 7, ix + 3));
      let h = p * (0.5 + 0.5 * along);
      h += 0.06 * Math.sin(2 * Math.PI * (y * 2.2 - fx * 1.1)) * p;
      const ring = 0.82 + 0.34 * vn(0, v, 1, 9, ix + 101); // ring-dyed streaks
      o.h = h;
      o.s = (0.7 + 0.32 * h) * ring;
      o.l = hash(ix, iy, 7) > 0.988 ? 0.3 : 0;
      o.r = 0.8 - 0.06 * h;
    } else {
      const along = 1 - 0.5 * (1 - sstep(0, 0.5, fx)) - 0.5 * sstep(0.5, 1, fx);
      const h = yarn(fy, 0.9) * along * 0.85;
      o.h = h;
      o.s = 0.95;
      o.l = 0.12 + 0.62 * h;
      o.r = 0.86;
    }
    o.l += Math.max(0, fbm(u, v, 4, 3, 21) - 0.55) * 0.4; // washed-out patches
  },
  /** Satin: long floats with faint streaks, tied down every fifth thread. */
  silk(u, v, o) {
    const N = 120;
    const x = u * N;
    const y = v * N;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const p = yarn(fy, 0.98);
    const tie = wrap(ix - 2 * iy, 5) === 0 ? Math.exp(-((fx - 0.5) ** 2) / 0.03) : 0;
    const streak = vn(u, v, 3, 48, 13);
    o.h = 0.55 + 0.3 * p - 0.4 * tie * p;
    o.s = 0.92 + 0.07 * streak + 0.03 * p;
    o.l = 0;
    o.r = 0.3 + 0.14 * (1 - p) + 0.06 * streak;
  },
  /** Fine heathered stockinette. */
  jersey: knitWeave(30, 40, 0.12, 0.1, 0.88, 0.2, 3),
  /** Chunky stockinette with a wool halo. */
  knit: knitWeave(10, 13, 0.42, 0.05, 0.95, 0.36, 7),
  /** Two jittered layers of loops with dark gaps between them. */
  terry(u, v, o) {
    let best = 0;
    let id = 0;
    for (let layer = 0; layer < 2; layer++) {
      const G = 30;
      const off = layer * 0.5;
      const x = u * G + off;
      const y = v * G + off;
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const cx = wrap(ix + i, G);
          const cy = wrap(iy + j, G);
          const s = 100 + layer * 10;
          const qx = ix + i + 0.2 + 0.6 * hash(cx, cy, s);
          const qy = iy + j + 0.2 + 0.6 * hash(cx, cy, s + 1);
          const hh = hash(cx, cy, s + 2);
          const d = Math.hypot(x - qx, y - qy) / (0.55 + 0.25 * hh);
          if (d < 1) {
            const b = Math.sqrt(1 - d * d) * (0.6 + 0.4 * hh) * (0.82 + 0.18 * sstep(0, 0.5, d));
            if (b > best) {
              best = b;
              id = hash(cx, cy, s + 3);
            }
          }
        }
    }
    o.h = best;
    o.s = 0.5 + 0.55 * best + (id - 0.5) * 0.1;
    o.l = 0;
    o.r = 0.95;
  },
  /** Brushed pile with small pills. */
  fleece(u, v, o) {
    const base = fbm(u, v, 12, 4, 31);
    const fine = fbm(u, v, 96, 2, 51);
    const G = 22;
    const x = u * G;
    const y = v * G;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let pill = 0;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const cx = wrap(ix + i, G);
        const cy = wrap(iy + j, G);
        if (hash(cx, cy, 41) > 0.45) continue;
        const qx = ix + i + 0.2 + 0.6 * hash(cx, cy, 42);
        const qy = iy + j + 0.2 + 0.6 * hash(cx, cy, 43);
        const d = Math.hypot(x - qx, y - qy) / 0.3;
        if (d < 1) pill = Math.max(pill, (1 - d * d) ** 1.5 * (0.6 + 0.4 * hash(cx, cy, 44)));
      }
    const h = 0.5 * base + 0.35 * pill + 0.15 * fine;
    o.h = h;
    o.s = 0.86 + 0.18 * h + (fine - 0.5) * 0.08;
    o.l = 0;
    o.r = 0.97;
  },
};

/** Tangent-space normals from a tiling height field (central differences, wrapped). */
function writeNormals(out: Uint8ClampedArray, H: Float32Array, size: number, strength: number) {
  for (let y = 0; y < size; y++) {
    const above = ((y - 1 + size) % size) * size;
    const below = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const dx = H[y * size + ((x + 1) % size)]! - H[y * size + ((x - 1 + size) % size)]!;
      const dy = H[below + x]! - H[above + x]!;
      let nx = -dx * strength;
      let ny = -dy * strength;
      const l = Math.hypot(nx, ny, 1);
      nx /= l;
      ny /= l;
      const i = (y * size + x) * 4;
      out[i] = (nx * 0.5 + 0.5) * 255;
      out[i + 1] = (ny * 0.5 + 0.5) * 255;
      out[i + 2] = (0.5 / l + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
}

interface FabricCanvases {
  readonly normal: HTMLCanvasElement;
  readonly detail: HTMLCanvasElement;
}
const fabricCache = new Map<string, FabricCanvases>();

function fabricCanvases(fabric: FabricPreset, size: number): FabricCanvases {
  const key = `${fabric.id}@${size}`;
  const hit = fabricCache.get(key);
  if (hit) return hit;
  const weave = WEAVES[fabric.id];
  const H = new Float32Array(size * size);
  const o: Texel = { h: 0, s: 1, l: 0, r: 0.9 };
  const detail = document.createElement('canvas');
  const normal = document.createElement('canvas');
  detail.width = detail.height = normal.width = normal.height = size;
  const dg = detail.getContext('2d')!;
  const ng = normal.getContext('2d')!;
  const di = dg.createImageData(size, size);
  const ni = ng.createImageData(size, size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      weave((x + 0.5) / size, (y + 0.5) / size, o);
      const i = y * size + x;
      const j = i * 4;
      H[i] = o.h;
      di.data[j] = clamp01(o.s / DETAIL_SHADE_MAX) * 255;
      di.data[j + 1] = clamp01(o.l) * 255;
      di.data[j + 2] = clamp01(o.r) * 255;
      di.data[j + 3] = 255;
    }
  // Gradients per texel grow as the tile shrinks: scale strength with size to keep the slope.
  writeNormals(ni.data, H, size, FABRIC_LOOK[fabric.id].bump * (size / 512));
  dg.putImageData(di, 0, 0);
  ng.putImageData(ni, 0, 0);
  const out = { normal, detail };
  fabricCache.set(key, out);
  return out;
}

/**
 * Tileable yarn maps for a fabric (built once per fabric and size, then cached): a tangent-space
 * normal map and a detail map (see the module comment). Both repeat; lay them at
 * `WEAVE_REPEAT_M`. The textures are new each call so the caller may dispose them.
 */
export function fabricMaps(
  fabric: FabricPreset,
  quality: TextureQuality,
): { normal: THREE.CanvasTexture; detail: THREE.CanvasTexture } {
  const c = fabricCanvases(fabric, quality === 'high' ? 512 : 256);
  const tex = (canvas: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  return { normal: tex(c.normal), detail: tex(c.detail) };
}

// ---------- garment albedo ----------

/** Left-hand normals of each segment (closed: including the last-to-first one). */
function segmentNormals(pts: readonly Pt[], closed: boolean): Pt[] {
  const n: Pt[] = [];
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1;
    n.push([-dz / l, dx / l]);
  }
  return n;
}

/** Offset a polyline or polygon by d along its left-hand normals (mitred, capped). */
function offsetPts(pts: readonly Pt[], d: number, closed: boolean): Pt[] {
  const n = segmentNormals(pts, closed);
  if (n.length === 0) return pts.slice();
  return pts.map((p, i) => {
    const n1 = closed ? n[(i - 1 + n.length) % n.length]! : n[Math.max(0, i - 1)]!;
    const n2 = closed ? n[i % n.length]! : n[Math.min(n.length - 1, i)]!;
    let mx = n1[0] + n2[0];
    let mz = n1[1] + n2[1];
    const ml = Math.hypot(mx, mz) || 1;
    mx /= ml;
    mz /= ml;
    const k = d / Math.max(0.35, mx * n1[0] + mz * n1[1]);
    return [p[0] + mx * k, p[1] + mz * k] as const;
  });
}

/** +1 if the polygon's left-hand normals point inward, else -1. */
function inwardSign(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a > 0 ? 1 : -1;
}

/**
 * Albedo: base colour, soft dye variation, a folded and stitched hem, and the garment's decor,
 * in the garment's UV space (uniform texel density). The yarn detail is applied by the material.
 */
export function garmentAlbedo(
  manifest: GarmentManifest,
  geometry: GarmentGeometry,
  colour: Colour,
  quality: TextureQuality = 'high',
): THREE.CanvasTexture {
  const size = quality === 'high' ? 2048 : 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const { minX, minZ, maxX, maxZ } = geometry.bounds;
  const span = Math.max(maxX - minX, maxZ - minZ);
  const px = (x: number) => ((x - minX) / span) * size;
  const pz = (z: number) => ((z - minZ) / span) * size;
  const m = (w: number) => (w / span) * size;
  const path = (pts: readonly Pt[], closed: boolean) => {
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(px(p[0]), pz(p[1])) : g.moveTo(px(p[0]), pz(p[1]))));
    if (closed) g.closePath();
  };
  const base = colour.base;
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);

  // Soft dye variation so large flat areas don't look plastic.
  const noise = document.createElement('canvas');
  noise.width = noise.height = 128;
  const nc = noise.getContext('2d')!;
  const ni = nc.createImageData(128, 128);
  for (let y = 0; y < 128; y++)
    for (let x = 0; x < 128; x++) {
      const val = 128 + (fbm(x / 128, y / 128, 4, 4, 77) - 0.5) * 120;
      const j = (y * 128 + x) * 4;
      ni.data[j] = ni.data[j + 1] = ni.data[j + 2] = val;
      ni.data[j + 3] = 255;
    }
  nc.putImageData(ni, 0, 0);
  g.save();
  g.globalCompositeOperation = 'soft-light';
  g.globalAlpha = 0.45;
  g.imageSmoothingQuality = 'high';
  g.drawImage(noise, 0, 0, size, size);
  g.restore();

  // A row of stitches with a little shadow under and a highlight on top.
  const stitches = (pts: readonly Pt[], closed: boolean, col: string, w = 0.0016) => {
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.setLineDash([m(0.0042), m(0.003)]);
    g.lineWidth = m(w);
    g.strokeStyle = 'rgba(30,20,10,0.18)';
    g.translate(0, m(0.0007));
    path(pts, closed);
    g.stroke();
    g.translate(0, -m(0.0007));
    g.strokeStyle = col;
    path(pts, closed);
    g.stroke();
    g.lineWidth = m(w * 0.4);
    g.strokeStyle = 'rgba(255,255,255,0.28)';
    g.translate(0, -m(0.0004));
    path(pts, closed);
    g.stroke();
    g.restore();
  };

  // Hem: a folded band with a shadow along its inner edge and two rows of stitches.
  const O: Pt[] = manifest.outline.map((p) => [p.at[0], p.at[1]] as const);
  const sgn = inwardSign(O);
  const inner = offsetPts(O, 0.015 * sgn, true);
  g.save();
  path(O, true);
  g.clip();
  path(O, true);
  inner
    .slice()
    .reverse()
    .forEach((p, i) => (i ? g.lineTo(px(p[0]), pz(p[1])) : g.moveTo(px(p[0]), pz(p[1]))));
  g.closePath();
  g.fillStyle = shade(base, 0.95);
  g.fill('evenodd');
  g.filter = `blur(${m(0.0018)}px)`;
  g.lineWidth = m(0.003);
  g.strokeStyle = 'rgba(50,30,10,0.2)';
  path(offsetPts(O, 0.0165 * sgn, true), true);
  g.stroke();
  g.filter = 'none';
  g.lineWidth = m(0.0012);
  g.strokeStyle = 'rgba(255,255,255,0.22)';
  path(offsetPts(O, 0.0145 * sgn, true), true);
  g.stroke();
  g.lineWidth = m(0.004);
  g.strokeStyle = 'rgba(50,30,10,0.12)';
  path(O, true);
  g.stroke();
  stitches(offsetPts(O, 0.0055 * sgn, true), true, shade(base, 0.66));
  stitches(offsetPts(O, 0.0105 * sgn, true), true, shade(base, 0.66));
  g.restore();

  const tone = (t: string) =>
    t === 'trim'
      ? colour.trim
      : t === 'accent'
        ? colour.accent
        : t === 'shade'
          ? shade(base, 0.85)
          : shade(base, 0.78);
  for (const d of manifest.decor) {
    const col = tone(d.tone);
    const pts = d.points;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    if (d.kind === 'circle') {
      const [cx, cz] = pts[0]!;
      const r = m(d.width);
      if (d.fill && d.width > 0.01) {
        // A print: flat ink, slightly worn.
        g.fillStyle = col;
        g.beginPath();
        g.arc(px(cx), pz(cz), r, 0, Math.PI * 2);
        g.fill();
        g.save();
        g.clip();
        g.globalAlpha = 0.08;
        g.fillStyle = base;
        for (let i = 0; i < 900; i++) {
          const a = hash(i, 1, 5) * Math.PI * 2;
          const rr = Math.sqrt(hash(i, 2, 5)) * r;
          g.fillRect(
            px(cx) + Math.cos(a) * rr,
            pz(cz) + Math.sin(a) * rr,
            1 + hash(i, 3, 5) * m(0.003),
            1 + hash(i, 4, 5) * 2,
          );
        }
        g.restore();
      } else if (d.fill) {
        // A button: shadow, a soft highlight and four holes.
        g.save();
        g.shadowColor = 'rgba(40,25,10,0.35)';
        g.shadowBlur = m(0.002);
        g.shadowOffsetY = m(0.001);
        g.fillStyle = col;
        g.beginPath();
        g.arc(px(cx), pz(cz), r, 0, Math.PI * 2);
        g.fill();
        g.restore();
        const gr = g.createRadialGradient(px(cx) - r * 0.3, pz(cz) - r * 0.4, 0, px(cx), pz(cz), r);
        gr.addColorStop(0, 'rgba(255,255,255,0.35)');
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr;
        g.beginPath();
        g.arc(px(cx), pz(cz), r, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = shade(col, 0.55);
        for (const [ox, oz] of [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ] as const) {
          g.beginPath();
          g.arc(px(cx) + ox * r * 0.28, pz(cz) + oz * r * 0.28, r * 0.11, 0, Math.PI * 2);
          g.fill();
        }
      } else {
        g.strokeStyle = col;
        g.lineWidth = m(0.002);
        g.beginPath();
        g.arc(px(cx), pz(cz), r, 0, Math.PI * 2);
        g.stroke();
      }
      continue;
    }
    let shape: readonly Pt[] = pts;
    if (d.kind === 'rect' && pts.length >= 2) {
      const [a, b] = [pts[0]!, pts[1]!];
      shape = [
        [a[0], a[1]],
        [b[0], a[1]],
        [b[0], b[1]],
        [a[0], b[1]],
      ];
    }
    const closed = d.fill || d.kind === 'rect';
    if (d.fill) {
      // A patch: casts a slight shadow and is stitched down.
      g.save();
      g.shadowColor = 'rgba(40,25,10,0.28)';
      g.shadowBlur = m(0.005);
      g.shadowOffsetY = m(0.0018);
      g.fillStyle = col;
      path(shape, true);
      g.fill();
      g.restore();
      stitches(offsetPts(shape, 0.004 * inwardSign(shape), true), true, shade(col, 0.68), 0.0013);
    } else if (d.tone === 'seam') {
      // A seam: soft shadow, the crease, a highlight beside it and a line of topstitching.
      g.save();
      g.filter = `blur(${m(0.0015)}px)`;
      g.lineWidth = m(0.004);
      g.strokeStyle = 'rgba(40,25,10,0.12)';
      path(offsetPts(shape, 0.0015, closed), closed);
      g.stroke();
      g.restore();
      g.lineWidth = m(d.width);
      g.strokeStyle = col;
      path(shape, closed);
      g.stroke();
      g.lineWidth = m(d.width * 0.5);
      g.strokeStyle = 'rgba(255,255,255,0.16)';
      path(offsetPts(shape, -d.width * 0.6, closed), closed);
      g.stroke();
      stitches(offsetPts(shape, 0.0045, closed), closed, shade(base, 0.66), 0.0013);
    } else {
      g.lineWidth = m(d.width);
      g.strokeStyle = col;
      path(shape, closed);
      g.stroke();
      if (d.width >= 0.008) {
        // Ribbing across wide trims (collars, cuffs, waistbands).
        g.save();
        g.lineWidth = m(0.0011);
        g.strokeStyle = shade(col, 0.82);
        g.lineCap = 'butt';
        const step = 0.0036;
        const half = d.width * 0.45;
        const segs = shape.length - (closed ? 0 : 1);
        for (let i = 0; i < segs; i++) {
          const a = shape[i]!;
          const b = shape[(i + 1) % shape.length]!;
          const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (L < 1e-6) continue;
          const tx = (b[0] - a[0]) / L;
          const tz = (b[1] - a[1]) / L;
          g.beginPath();
          for (let s = step / 2; s < L; s += step) {
            const cx = a[0] + tx * s;
            const cz = a[1] + tz * s;
            g.moveTo(px(cx - tz * half), pz(cz + tx * half));
            g.lineTo(px(cx + tz * half), pz(cz - tx * half));
          }
          g.stroke();
        }
        g.restore();
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// ---------- table ----------

/**
 * Warm wood table top in the original style: six long planks on a soft warm gradient with fine,
 * nearly straight grain, now as continuous fibres with a little relief and sheen variation.
 */
export function woodTexture(quality: TextureQuality = 'high'): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} {
  const size = quality === 'high' ? 1024 : 512;
  const px1 = size / 1024; // one pixel at 1024
  const planks = 6;
  const ph = size / planks;
  // The original gradient across the table: #b98d5f → #c49a6b → #b48659.
  const stops = [
    [185, 141, 95],
    [196, 154, 107],
    [180, 134, 89],
  ] as const;
  // Each plank a touch darker than the last, as before.
  const plankShade = Array.from({ length: planks }, (_, p) => 1 - (0.03 + 0.05 * hash(p, 1, 9)));
  const make = () => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    return { c, g, img: g.createImageData(size, size) };
  };
  const albedo = make();
  const rough = make();
  const normal = make();
  const H = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const p = Math.min(planks - 1, Math.floor(y / ph));
    const ly = (y - p * ph) / ph;
    const py = (y - p * ph) / px1; // distance into the plank, in 1024 px
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const k = u < 0.5 ? u * 2 : (u - 0.5) * 2;
      const a = stops[u < 0.5 ? 0 : 1];
      const b = stops[u < 0.5 ? 1 : 2];
      // Fine grain lines along the plank that wander gently and fade in and out.
      const t = ly * 22 + 1.6 * vn(u, ly, 2, 4, p * 7 + 1) + 0.3 * vn(u, ly, 7, 6, p * 7 + 2);
      const f = t - Math.floor(t);
      const line =
        sstep(0.68, 0.88, f) * (1 - sstep(0.9, 1, f)) * (0.2 + 0.8 * vn(u, ly, 4, 22, p * 7 + 3));
      const streak = vn(u, ly, 3, 120, p * 7 + 4);
      const band = vn(u, ly, 2, 8, p * 7 + 6); // soft wider stripes of figure
      const pore = sstep(0.8, 0.9, vn(u, ly, 160, 320, p * 7 + 5));
      let s =
        plankShade[p]! *
        (0.95 + 0.08 * band) *
        (1 - 0.16 * line - 0.05 * (streak - 0.5) - 0.05 * pore);
      let h = 0.3 * line + 0.08 * streak - 0.15 * pore;
      const r = 0.58 + 0.08 * line + 0.05 * pore;
      // The joint between planks: a thin dark line with a faint highlight below.
      if (py < 2) {
        s *= 0.68;
        h = -1;
      } else if (py < 3) s *= 1.04;
      const i = y * size + x;
      const j = i * 4;
      H[i] = h;
      albedo.img.data[j] = (a[0] + (b[0] - a[0]) * k) * s;
      albedo.img.data[j + 1] = (a[1] + (b[1] - a[1]) * k) * s;
      albedo.img.data[j + 2] = (a[2] + (b[2] - a[2]) * k) * s;
      albedo.img.data[j + 3] = 255;
      rough.img.data[j] = rough.img.data[j + 1] = rough.img.data[j + 2] = clamp01(r) * 255;
      rough.img.data[j + 3] = 255;
    }
  }
  writeNormals(normal.img.data, H, size, 1.0 * px1);
  for (const x of [albedo, rough, normal]) x.g.putImageData(x.img, 0, 0);
  const tex = (c: HTMLCanvasElement, srgb = false) => {
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  return { map: tex(albedo.c, true), roughnessMap: tex(rough.c), normalMap: tex(normal.c) };
}
