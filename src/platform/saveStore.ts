/**
 * Versioned local save (settings + personal bests). No accounts, no network.
 * Unreadable data is backed up and replaced by defaults rather than crashing: an invalid setting
 * or best record loses only that entry, and only a broken outer shape resets the whole save.
 */
import { z } from 'zod';
import {
  DEFAULT_SETTINGS,
  type SaveData,
  type SaveStore,
  type Settings,
} from '../application/ports';

type BestRecord = SaveData['bests'][string];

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
  textures: z.enum(['low', 'high']),
  invertWheel: z.boolean(),
});

const BestSchema = z.object({
  quality: z.number().int().min(0).max(100),
  points: z.number().int().min(0),
  medal: z.enum(['none', 'bronze', 'silver', 'gold', 'perfect']),
  // Only a tie-breaker. Older builds could store a negative time (pause time leaking across a
  // NaN reset): keep the medal and clamp the time rather than discard the record.
  timeMs: z
    .number()
    .finite()
    .transform((t) => Math.max(0, t)),
  profileId: z.string(),
  rulesetVersion: z.number().int(),
  garmentVersion: z.number().int(),
  at: z.string(),
});

/**
 * The save's outer shape only. Settings and bests are validated entry by entry in `load`, so one
 * bad value (a renamed option, a damaged record) costs that entry, never the whole save.
 */
const SaveV1 = z.object({
  version: z.literal(1),
  settings: z.record(z.string(), z.unknown()),
  bests: z.record(z.string(), z.unknown()),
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
      const dropped: string[] = [];

      // Missing settings (added in later releases) and invalid ones fall back to defaults.
      const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
      for (const [name, schema] of Object.entries(SettingsSchema.shape)) {
        if (!(name in parsed.settings)) continue;
        const r = schema.safeParse(parsed.settings[name]);
        if (r.success) settings[name] = r.data;
        else dropped.push(`settings.${name}`);
      }

      const bests: Record<string, BestRecord> = {};
      for (const [levelId, record] of Object.entries(parsed.bests)) {
        const r = BestSchema.safeParse(record);
        if (r.success) bests[levelId] = r.data;
        else dropped.push(`bests.${levelId}`);
      }

      if (dropped.length) {
        console.warn(`Save data partly unreadable; dropped ${dropped.join(', ')} (backup kept).`);
        this.backup(raw);
      }
      return {
        settings: settings as unknown as Settings,
        bests,
        tutorialDone: parsed.tutorialDone,
      };
    } catch (e) {
      console.warn('Save data unreadable; starting fresh (backup kept).', e);
      if (raw) this.backup(raw);
      return defaults;
    }
  }

  private backup(raw: string) {
    try {
      this.storage?.setItem(`${this.key}.corrupt`, raw);
    } catch {
      /* storage full or blocked: nothing else to do */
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

function safeLocalStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // e.g. blocked third-party storage
  }
}
