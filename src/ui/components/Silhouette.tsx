/** A garment's flat outline in its colour. Cheap: reads the manifest only, no mesh or folds. */
import type { GarmentManifest } from '../../domain/garment/schema';

export function Silhouette({
  manifest,
  colourId,
  size = 56,
  muted = false,
}: {
  manifest: GarmentManifest;
  colourId?: string | undefined;
  size?: number;
  muted?: boolean;
}) {
  const pts = manifest.outline.map((p) => p.at);
  const xs = pts.map((p) => p[0]);
  const zs = pts.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minZ = Math.min(...zs);
  const w = Math.max(...xs) - minX;
  const h = Math.max(...zs) - minZ;
  const pad = Math.max(w, h) * 0.06;
  const c = manifest.colours.find((v) => v.id === colourId) ?? manifest.colours[0]!;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`${minX - pad} ${minZ - pad} ${w + 2 * pad} ${h + 2 * pad}`}
      aria-hidden
      focusable="false"
    >
      <polygon
        points={pts.map((p) => `${p[0]},${p[1]}`).join(' ')}
        fill={muted ? '#d9dce3' : c.base}
        stroke={muted ? '#b9bec9' : c.trim}
        strokeWidth={Math.max(w, h) * 0.025}
        strokeLinejoin="round"
      />
    </svg>
  );
}
