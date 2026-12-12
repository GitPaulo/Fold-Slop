/**
 * Content catalogue: validates garment manifests and levels at load time and builds level
 * bundles (geometry, fold targets, evaluation context) on demand, cached.
 */
import type { ContentRepository, LevelBundle } from '../domain/bundle';
import { compileProfile } from '../domain/folding/folds';
import { FABRICS } from '../domain/garment/fabrics';
import { buildGarmentGeometry } from '../domain/garment/mesh';
import { GarmentManifest } from '../domain/garment/schema';
import { validateGeometry } from '../domain/garment/validate';
import { LevelDef } from '../domain/progression/levels';
import { BASE_POINTS } from '../domain/scoring/types';
import { LAYER_SPACING, TABLE } from '../domain/table';
import { LEVELS } from './levels';

export class ContentError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid game content:\n- ${problems.join('\n- ')}`);
    this.name = 'ContentError';
  }
}

const rawManifests = import.meta.glob<unknown>('./garments/*.json', {
  eager: true,
  import: 'default',
});

export class ContentCatalog implements ContentRepository {
  private readonly cache = new Map<string, LevelBundle>();

  private constructor(
    readonly garments: ReadonlyMap<string, GarmentManifest>,
    private readonly levelList: readonly LevelDef[],
  ) {}

  static load(
    manifests: Record<string, unknown> = rawManifests,
    levels: readonly unknown[] = LEVELS,
  ): ContentCatalog {
    const problems: string[] = [];
    const garments = new Map<string, GarmentManifest>();
    for (const [path, raw] of Object.entries(manifests)) {
      const r = GarmentManifest.safeParse(raw);
      if (!r.success) {
        problems.push(
          `${path}: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
        );
        continue;
      }
      if (garments.has(r.data.id)) problems.push(`${path}: duplicate garment id ${r.data.id}`);
      garments.set(r.data.id, r.data);
    }
    const parsed: LevelDef[] = [];
    const ids = new Set<string>();
    for (const raw of levels) {
      const r = LevelDef.safeParse(raw);
      if (!r.success) {
        problems.push(
          `level: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
        );
        continue;
      }
      const l = r.data;
      if (ids.has(l.id)) problems.push(`level ${l.id}: duplicate id`);
      const g = garments.get(l.garmentId);
      if (!g) problems.push(`level ${l.id}: unknown garment ${l.garmentId}`);
      else {
        for (const p of l.profiles)
          if (!g.profiles.some((gp) => gp.id === p))
            problems.push(`level ${l.id}: unknown profile ${p}`);
        if (l.colour && !g.colours.some((c) => c.id === l.colour))
          problems.push(`level ${l.id}: unknown colour ${l.colour}`);
      }
      // Requirements must refer to earlier levels (prevents cycles).
      for (const req of l.requires)
        if (!ids.has(req))
          problems.push(`level ${l.id}: requires ${req}, which is not an earlier level`);
      ids.add(l.id);
      parsed.push(l);
    }
    if (problems.length) throw new ContentError(problems);
    return new ContentCatalog(garments, parsed);
  }

  levels(): readonly LevelDef[] {
    return this.levelList;
  }

  bundle(levelId: string): LevelBundle {
    const cached = this.cache.get(levelId);
    if (cached) return cached;
    const level = this.levelList.find((l) => l.id === levelId);
    if (!level) throw new ContentError([`unknown level ${levelId}`]);
    const manifest = this.garments.get(level.garmentId)!;
    const geometry = buildGarmentGeometry(manifest);
    const report = validateGeometry(geometry);
    if (!report.valid)
      throw new ContentError(
        report.issues.map((i) => `${manifest.id} geometry ${i.check}: ${i.message}`),
      );
    const fabric = FABRICS[manifest.fabric];
    const targets = manifest.profiles
      .filter((p) => level.profiles.includes(p.id))
      .flatMap((p) => compileProfile(geometry, p, manifest.symmetries, fabric.thickness));
    const colour = manifest.colours.find((c) => c.id === level.colour) ?? manifest.colours[0]!;
    const bundle: LevelBundle = {
      level,
      manifest,
      geometry,
      fabric,
      targets,
      colour,
      evaluation: {
        geometry,
        targets,
        table: TABLE,
        layerSpacing: Math.max(LAYER_SPACING, fabric.thickness),
        basePoints: BASE_POINTS[manifest.tier],
      },
    };
    this.cache.set(levelId, bundle);
    return bundle;
  }
}
