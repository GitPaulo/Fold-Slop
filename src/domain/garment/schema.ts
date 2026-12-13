/**
 * Garment asset contract (versioned, validated with Zod at load time).
 *
 * A garment is authored as a flat 2D pattern in table coordinates (metres):
 *   x → right, z → toward the player (bottom of the garment), y → up (out of the table).
 * The simulation mesh, UVs, landmarks and edge samples are generated deterministically
 * from the pattern, so a manifest + generator version fully identifies the geometry.
 * Visual decoration (trim, seams, pockets) lives in `decor` and never affects physics.
 */
import { z } from 'zod';

export const MANIFEST_FORMAT_VERSION = 1;

const Vec2 = z.tuple([z.number().finite(), z.number().finite()]);
export type Vec2 = z.infer<typeof Vec2>;

export const FabricPresetId = z.enum([
  'silk',
  'cotton',
  'terry',
  'jersey',
  'knit',
  'denim',
  'fleece',
]);
export type FabricPresetId = z.infer<typeof FabricPresetId>;

export const Symmetry = z.enum(['mirrorX', 'mirrorZ', 'rot180', 'rot90']);
export type Symmetry = z.infer<typeof Symmetry>;

const OutlinePoint = z.object({
  at: Vec2,
  /** Optional landmark name for this corner, e.g. "hem-left". */
  name: z
    .string()
    .regex(/^[a-z][a-z0-9-]*$/)
    .optional(),
});

/**
 * One fold: everything on the RIGHT of the directed line a→b (standing at `a` facing `b`, seen
 * from above with x right and z toward the player) is lifted and flipped over the line.
 * Lines are expressed in the coordinates of the configuration produced by the previous steps.
 */
const FoldStep = z.object({
  label: z.string().min(1),
  /** Short imperative hint shown to the player, e.g. "Fold the right sleeve in". */
  hint: z.string().min(1),
  a: Vec2,
  b: Vec2,
});
export type FoldStep = z.infer<typeof FoldStep>;

const FoldProfile = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  name: z.string().min(1),
  steps: z.array(FoldStep).min(1).max(6),
});
export type FoldProfile = z.infer<typeof FoldProfile>;

const DecorStroke = z.object({
  kind: z.enum(['line', 'polyline', 'rect', 'circle']),
  points: z.array(Vec2).min(1),
  /** Stroke width or circle radius in metres. */
  width: z.number().positive().max(0.1),
  /** Colour role resolved against the variant palette. */
  tone: z.enum(['trim', 'seam', 'accent', 'shade']),
  fill: z.boolean().optional(),
});

const ColourVariant = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  name: z.string(),
  base: z.string().regex(/^#[0-9a-f]{6}$/i),
  trim: z.string().regex(/^#[0-9a-f]{6}$/i),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i),
});

export const GarmentManifest = z
  .object({
    format: z.literal(MANIFEST_FORMAT_VERSION),
    id: z.string().regex(/^[a-z][a-z0-9-]*$/),
    version: z.number().int().positive(),
    name: z.string().min(1),
    tier: z.enum(['tutorial', 'everyday', 'advanced']),
    fabric: FabricPresetId,
    /** Target simulation edge length in metres (controls vertex count). */
    resolution: z.number().min(0.01).max(0.05),
    /** Closed simple outline (either winding; normalised at build time), at least 3 points. */
    outline: z.array(OutlinePoint).min(3),
    symmetries: z.array(Symmetry),
    /** Grab patch radius in metres. */
    grabRadius: z.number().min(0.01).max(0.08),
    profiles: z.array(FoldProfile).min(1),
    decor: z.array(DecorStroke),
    colours: z.array(ColourVariant).min(1),
    provenance: z.object({
      author: z.string(),
      licence: z.string(),
      notes: z.string().optional(),
    }),
  })
  .superRefine((m, ctx) => {
    const ids = new Set<string>();
    for (const p of m.profiles) {
      if (ids.has(p.id)) ctx.addIssue({ code: 'custom', message: `duplicate profile id ${p.id}` });
      ids.add(p.id);
    }
    const names = new Set<string>();
    for (const p of m.outline) {
      if (!p.name) continue;
      if (names.has(p.name))
        ctx.addIssue({ code: 'custom', message: `duplicate landmark ${p.name}` });
      names.add(p.name);
    }
  });
export type GarmentManifest = z.infer<typeof GarmentManifest>;

/** Physical fabric parameters (SI) used by the solver adapter and rendering. */
export interface FabricPreset {
  readonly id: FabricPresetId;
  readonly label: string;
  /** kg/m² */
  readonly density: number;
  /** N/m */
  readonly triKe: number;
  /** N/m */
  readonly triKa: number;
  /** N·m */
  readonly edgeKe: number;
  readonly friction: number;
  readonly clothFriction: number;
  /** 1/s */
  readonly dampingRate: number;
  /** s */
  readonly strainDamping: number;
  /** Visual/physical thickness of one layer in metres (scoring tolerance and rendering). */
  readonly thickness: number;
  /** Surface roughness for PBR rendering. */
  readonly roughness: number;
  /** Weave pattern used by the procedural normal map. */
  readonly weave: 'plain' | 'terry' | 'knit' | 'twill' | 'satin' | 'fleece';
}
