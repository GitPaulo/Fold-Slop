import type { FoldTarget } from './folding/folds';
import type { GarmentGeometry } from './garment/mesh';
import type { FabricPreset, GarmentManifest } from './garment/schema';
import type { LevelDef } from './progression/levels';
import type { EvaluationContext } from './scoring/evaluate';

/** Everything needed to play and score one level, derived from validated content. */
export interface LevelBundle {
  readonly level: LevelDef;
  readonly manifest: GarmentManifest;
  readonly geometry: GarmentGeometry;
  readonly fabric: FabricPreset;
  readonly targets: readonly FoldTarget[];
  readonly evaluation: EvaluationContext;
  readonly colour: GarmentManifest['colours'][number];
}

export interface ContentRepository {
  levels(): readonly LevelDef[];
  bundle(levelId: string): LevelBundle;
}
