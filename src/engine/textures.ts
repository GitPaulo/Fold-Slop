/**
 * Procedural textures drawn on canvases: fabric albedo with the garment's decor (trim, seams,
 * pockets), tileable weave normal maps per fabric, and the wooden table top. Nothing to license.
 */
import * as THREE from 'three/webgpu';
import type { GarmentGeometry } from '../domain/garment/mesh';
import type { FabricPreset, GarmentManifest } from '../domain/garment/schema';

type Colour = GarmentManifest['colours'][number];

function shade(hex: string, f: number): string {
  const c = new THREE.Color(hex);
  c.multiplyScalar(f);
  return `#${c.getHexString()}`;
}

/** Albedo: base colour + decor strokes, in the garment's UV space (uniform texel density). */
export function garmentAlbedo(
  manifest: GarmentManifest,
  geometry: GarmentGeometry,
  colour: Colour,
  size = 1024,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  g.fillStyle = colour.base;
  g.fillRect(0, 0, size, size);
  const { minX, minZ, maxX, maxZ } = geometry.bounds;
  const span = Math.max(maxX - minX, maxZ - minZ);
  const px = (x: number) => ((x - minX) / span) * size;
  const pz = (z: number) => ((z - minZ) / span) * size;
  const m = (w: number) => (w / span) * size;
  const tone = (t: string) =>
    t === 'trim'
      ? colour.trim
      : t === 'accent'
        ? colour.accent
        : t === 'shade'
          ? shade(colour.base, 0.85)
          : shade(colour.base, 0.78);

  // Subtle mottling so large flat areas don't look plastic.
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  g.globalAlpha = 0.05;
  for (let i = 0; i < 1400; i++) {
    g.fillStyle = rnd() > 0.5 ? '#ffffff' : '#000000';
    const r = 2 + rnd() * 10;
    g.beginPath();
    g.arc(rnd() * size, rnd() * size, r, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;

  // Hem: a slightly darker band just inside the outline.
  g.save();
  g.beginPath();
  manifest.outline.forEach((p, i) =>
    i ? g.lineTo(px(p.at[0]), pz(p.at[1])) : g.moveTo(px(p.at[0]), pz(p.at[1])),
  );
  g.closePath();
  g.clip();
  g.strokeStyle = shade(colour.base, 0.86);
  g.lineWidth = m(0.012);
  g.stroke();
  g.setLineDash([m(0.006), m(0.004)]);
  g.strokeStyle = shade(colour.base, 0.7);
  g.lineWidth = m(0.0015);
  g.beginPath();
  manifest.outline.forEach((p, i) =>
    i ? g.lineTo(px(p.at[0]), pz(p.at[1])) : g.moveTo(px(p.at[0]), pz(p.at[1])),
  );
  g.closePath();
  g.stroke();
  g.setLineDash([]);
  g.restore();

  for (const d of manifest.decor) {
    g.strokeStyle = g.fillStyle = tone(d.tone);
    g.lineWidth = m(d.width);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const pts = d.points;
    if (d.kind === 'circle') {
      g.beginPath();
      g.arc(px(pts[0]![0]), pz(pts[0]![1]), m(d.width), 0, Math.PI * 2);
      if (d.fill) g.fill();
      else {
        g.lineWidth = m(0.002);
        g.stroke();
      }
    } else if (d.kind === 'rect' && pts.length >= 2) {
      const [a, b] = [pts[0]!, pts[1]!];
      if (d.fill) g.fillRect(px(a[0]), pz(a[1]), px(b[0]) - px(a[0]), pz(b[1]) - pz(a[1]));
      else g.strokeRect(px(a[0]), pz(a[1]), px(b[0]) - px(a[0]), pz(b[1]) - pz(a[1]));
    } else {
      g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo(px(p[0]), pz(p[1])) : g.moveTo(px(p[0]), pz(p[1]))));
      if (d.fill) {
        g.closePath();
        g.fill();
      } else g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Tileable tangent-space normal map approximating the fabric weave. */
export function weaveNormal(fabric: FabricPreset, size = 256): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const img = g.createImageData(size, size);
  const height = (x: number, y: number): number => {
    const u = (x / size) * Math.PI * 2;
    const v = (y / size) * Math.PI * 2;
    switch (fabric.weave) {
      case 'plain':
        return Math.sin(u * 32) * Math.sin(v * 32) * 0.5 + 0.5;
      case 'twill':
        return Math.sin((u + v) * 24) * 0.5 + 0.5;
      case 'satin':
        return Math.sin(u * 64) * 0.15 + 0.5;
      case 'knit':
        return Math.abs(Math.sin(u * 16 + Math.sin(v * 32) * 0.6)) * (0.6 + 0.4 * Math.sin(v * 32));
      case 'terry':
      case 'fleece': {
        // Pseudo-random loops/pile.
        const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        return (h - Math.floor(h)) * 0.6 + Math.sin(u * 48) * Math.sin(v * 48) * 0.2 + 0.2;
      }
    }
  };
  const strength =
    fabric.weave === 'satin' ? 0.6 : fabric.weave === 'terry' || fabric.weave === 'fleece' ? 3 : 2;
  // Each height contributes to four normals. Keep JS number precision at the seams.
  const heights = new Float64Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) heights[y * size + x] = height(x, y);
  const n = new THREE.Vector3();
  for (let y = 0; y < size; y++) {
    const above = ((y - 1 + size) % size) * size;
    const below = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const dx =
        heights[y * size + ((x + 1) % size)]! - heights[y * size + ((x - 1 + size) % size)]!;
      const dy = heights[below + x]! - heights[above + x]!;
      n.set(-dx * strength, -dy * strength, 1).normalize();
      const i = (y * size + x) * 4;
      img.data[i] = (n.x * 0.5 + 0.5) * 255;
      img.data[i + 1] = (n.y * 0.5 + 0.5) * 255;
      img.data[i + 2] = (n.z * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Warm wood table top. */
export function woodTexture(size = 1024): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, size, 0);
  grad.addColorStop(0, '#b98d5f');
  grad.addColorStop(0.5, '#c49a6b');
  grad.addColorStop(1, '#b48659');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  let seed = 3;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Planks
  const planks = 6;
  for (let p = 0; p < planks; p++) {
    const y0 = (p / planks) * size;
    g.fillStyle = `rgba(80, 50, 20, ${0.04 + rnd() * 0.06})`;
    g.fillRect(0, y0, size, size / planks);
    g.fillStyle = 'rgba(60, 35, 15, 0.35)';
    g.fillRect(0, y0, size, 2);
    // grain
    for (let k = 0; k < 40; k++) {
      g.strokeStyle = `rgba(90, 55, 25, ${0.05 + rnd() * 0.1})`;
      g.lineWidth = 1 + rnd() * 2;
      g.beginPath();
      const yy = y0 + rnd() * (size / planks);
      g.moveTo(0, yy);
      for (let x = 0; x <= size; x += 32) g.lineTo(x, yy + Math.sin(x * 0.01 + k) * 4 * rnd());
      g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
