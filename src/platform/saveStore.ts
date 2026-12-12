/**
 * Versioned local save (settings + personal bests). No accounts, no network.
 * Corrupt or unknown data is backed up and replaced by defaults rather than crashing.
 */
import { z } from 'zod';
import { DEFAULT_SETTINGS, type SaveData, type SaveStore } from '../application/ports';

export const SAVE_KEY = 'fold-slop/save';
export const SAVE_VERSION = 1;

const SettingsSchema = z.object({
  volume: z.number().min(0).max(1),
  muted: z.boolean(),
  musicVolume: z.number().min(0).max(1),
  uiSounds: z.boolean(),
  showShortcuts: z.boolean(),
  reducedMotion: z.enum(['system', 'on', 'off']),
  showGuide: z.boolean(),
  quality: z.enum(['performance', 'balanced', 'quality']),
  invertWheel: z.boolean(),
});

const BestSchema = z.object({
  quality: z.number().int().min(0).max(100),
  points: z.number().int().min(0),
  medal: z.enum(['none', 'bronze', 'silver', 'gold', 'perfect']),
  timeMs: z.number().min(0),
  profileId: z.string(),
  rulesetVersion: z.number().int(),
  garmentVersion: z.number().int(),
  at: z.string(),
});

const SaveV1 = z.object({
  version: z.literal(1),
  // Unknown/new settings keys fall back to defaults field by field.
  settings: SettingsSchema.partial(),
  bests: z.record(z.string(), BestSchema),
  tutorialDone: z.boolean(),
});

/** Migrations from older versions: version → function producing the next version's shape. */
const MIGRATIONS: Record<number, (old: Record<string, unknown>) => Record<string, unknown>> = {
  // 0 → 1: pre-release saves had no version field and stored bests at the top level.
  0: (old) => ({
    version: 1,
    settings: old['settings'] ?? {},
    bests: old['bests'] ?? {},
    tutorialDone: false,
  }),
};

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export class LocalSaveStore implements SaveStore {
  constructor(
    private readonly storage: KeyValueStorage | null = safeLocalStorage(),
    private readonly key = SAVE_KEY,
  ) {}

  load(): SaveData {
    const defaults: SaveData = { settings: DEFAULT_SETTINGS, bests: {}, tutorialDone: false };
    if (!this.storage) return defaults;
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(this.key);
      if (!raw) return defaults;
      let obj = JSON.parse(raw) as Record<string, unknown>;
      let version = typeof obj['version'] === 'number' ? (obj['version'] as number) : 0;
      while (version < SAVE_VERSION) {
        const migrate = MIGRATIONS[version];
        if (!migrate) throw new Error(`no migration from v${version}`);
        obj = migrate(obj);
        version = obj['version'] as number;
      }
      const parsed = SaveV1.parse(obj);
      return {
        settings: { ...DEFAULT_SETTINGS, ...stripUndefined(parsed.settings) },
        bests: parsed.bests,
        tutorialDone: parsed.tutorialDone,
      };
    } catch (e) {
      console.warn('Save data unreadable; starting fresh (backup kept).', e);
      try {
        if (raw) this.storage.setItem(`${this.key}.corrupt`, raw);
      } catch {
        /* storage full or blocked: nothing else to do */
      }
      return defaults;
    }
  }

  save(data: SaveData): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.key, JSON.stringify({ version: SAVE_VERSION, ...data }));
    } catch (e) {
      console.warn('Could not write save data.', e);
    }
  }
}

function stripUndefined<T extends object>(o: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

function safeLocalStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // e.g. blocked third-party storage
  }
}
