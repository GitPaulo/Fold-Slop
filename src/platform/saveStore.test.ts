import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../application/ports';
import { LocalSaveStore, SAVE_KEY, type KeyValueStorage } from './saveStore';

class MapStorage implements KeyValueStorage {
  map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

const best = {
  quality: 91,
  points: 91,
  medal: 'gold' as const,
  timeMs: 12000,
  profileId: 'half',
  rulesetVersion: 1,
  garmentVersion: 1,
  at: '2026-12-12T00:00:00.000Z',
};

describe('LocalSaveStore', () => {
  it('returns defaults when empty', () => {
    expect(new LocalSaveStore(new MapStorage()).load()).toEqual({
      settings: DEFAULT_SETTINGS,
      bests: {},
      tutorialDone: false,
    });
  });

  it('round-trips data with a version tag', () => {
    const s = new MapStorage();
    const store = new LocalSaveStore(s);
    const data = {
      settings: {
        ...DEFAULT_SETTINGS,
        volume: 0.2,
        musicVolume: 0,
        uiSounds: false,
        showShortcuts: false,
      },
      bests: { 'first-fold': best },
      tutorialDone: true,
    };
    store.save(data);
    expect(JSON.parse(s.getItem(SAVE_KEY)!).version).toBe(1);
    expect(store.load()).toEqual(data);
  });

  it('fills settings added in later releases with defaults', () => {
    const s = new MapStorage();
    s.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 1,
        settings: { volume: 0.1 },
        bests: { 'first-fold': best },
        tutorialDone: false,
      }),
    );
    const save = new LocalSaveStore(s).load();
    expect(save.settings).toEqual({ ...DEFAULT_SETTINGS, volume: 0.1 });
    expect(save.settings.showShortcuts).toBe(true);
    expect(save.bests['first-fold']).toEqual(best);
  });

  it('migrates unversioned saves', () => {
    const s = new MapStorage();
    s.setItem(SAVE_KEY, JSON.stringify({ bests: { 'first-fold': best } }));
    expect(new LocalSaveStore(s).load().bests['first-fold']).toEqual(best);
  });

  it('backs up corrupt data and starts fresh', () => {
    const s = new MapStorage();
    s.setItem(SAVE_KEY, '{not json');
    const data = new LocalSaveStore(s).load();
    expect(data.bests).toEqual({});
    expect(s.getItem(`${SAVE_KEY}.corrupt`)).toBe('{not json');
  });

  it('rejects out-of-range values', () => {
    const s = new MapStorage();
    s.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 1,
        settings: {},
        bests: { x: { ...best, quality: 400 } },
        tutorialDone: false,
      }),
    );
    expect(new LocalSaveStore(s).load().bests).toEqual({});
  });

  it('works without storage (private mode)', () => {
    const store = new LocalSaveStore(null);
    store.save({ settings: DEFAULT_SETTINGS, bests: {}, tutorialDone: true });
    expect(store.load().tutorialDone).toBe(false);
  });
});
