/**
 * Ports: the narrow contracts the application needs from the outside world.
 * Implemented by adapters in engine/ (solver + rendering) and platform/ (storage, audio, time).
 */
import type { LevelBundle } from '../domain/bundle';
import type { Bests, SpawnTransform } from '../domain/progression/levels';
import type { ClothSnapshot } from '../domain/scoring/evaluate';

export type Vec3 = readonly [number, number, number];

/** 'hand' is the primary grab; pins hold a point down while the hand works. */
export type HandleId = 'hand' | 'pin-0' | 'pin-1';

export interface MotionStats {
  readonly generation: number;
  /** m/s */
  readonly p95: number;
  readonly mean: number;
  readonly max: number;
}

export type RuntimeFault =
  | { readonly kind: 'nan'; readonly message: string }
  | { readonly kind: 'device-lost'; readonly message: string }
  | { readonly kind: 'error'; readonly message: string };

/** The simulated garment on the table. One active garment at a time. */
export interface ClothRuntime {
  /** Incremented whenever the cloth is (re)spawned or restored; snapshots carry it. */
  readonly generation: number;
  /**
   * Simulated seconds advanced so far (monotonic). Under GPU load the solver runs slower than
   * real time, so anything about cloth motion (settling, dwell) is timed with this.
   */
  readonly simTime: number;
  load(bundle: LevelBundle, spawn: SpawnTransform): Promise<void>;
  /** Respawn at the spawn pose; releases every handle. */
  reset(): void;
  /** Latest CPU copy of positions (for undo checkpoints), or null before the first readback. */
  checkpoint(): Float32Array | null;
  /** Restore positions (velocities zeroed); releases every handle. */
  restore(positions: Float32Array): void;
  grab(id: HandleId, vertex: number, target: Vec3): void;
  moveHandle(id: HandleId, target: Vec3): void;
  releaseHandle(id: HandleId): void;
  releaseAll(): void;
  readMotion(): Promise<MotionStats>;
  /** Fresh immutable snapshot of the current state. */
  readSnapshot(): Promise<ClothSnapshot>;
  onFault(listener: (fault: RuntimeFault) => void): () => void;
}

export interface Settings {
  readonly volume: number;
  readonly muted: boolean;
  readonly musicVolume: number;
  readonly uiSounds: boolean;
  readonly showShortcuts: boolean;
  readonly reducedMotion: 'system' | 'on' | 'off';
  readonly showGuide: boolean;
  readonly quality: 'performance' | 'balanced' | 'quality';
  /** Cloth and table texture detail: high adds sheen and doubles the texture sizes. */
  readonly textures: 'low' | 'high';
  readonly invertWheel: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  volume: 0.7,
  muted: false,
  musicVolume: 0.55,
  uiSounds: true,
  showShortcuts: true,
  reducedMotion: 'system',
  showGuide: true,
  quality: 'balanced',
  textures: 'high',
  invertWheel: false,
};

export interface SaveData {
  readonly settings: Settings;
  readonly bests: Bests;
  readonly tutorialDone: boolean;
}

export interface SaveStore {
  load(): SaveData;
  save(data: SaveData): void;
}

export interface Clock {
  now(): number;
  delay(ms: number): Promise<void>;
}

export type SoundCue = 'grab' | 'release' | 'pin' | 'submit' | 'success' | 'fail' | 'medal';

export interface AudioPort {
  play(cue: SoundCue): void;
}
