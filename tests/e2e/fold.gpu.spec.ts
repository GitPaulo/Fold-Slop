/**
 * Real-GPU end-to-end checks (local only: `npm run test:gpu`, needs Chrome + a WebGPU GPU).
 *
 * Plays the game through the same session commands a player issues (via the `?debug` API):
 * scripted folds, settle, score. This is the M1 exit criterion: ten consecutive attempts with no
 * NaN, no self-intersections, valid scores and medals, plus frame-time sanity.
 */
import { expect, test, type Page } from '@playwright/test';

interface Attempt {
  quality: number;
  medal: string;
  valid: boolean;
  reasons: string[];
  intersections: number;
  /** Intersections away from the fold crease (where contact is never relaxed). */
  outsideCrease: number;
  nan: boolean;
}

/**
 * Inside the crease band contact is off for vertices that start within restExclusionRadius
 * (docs/adr/0002), so a few tightly bent neighbours may interpenetrate there; it is invisible
 * inside the fold. Anywhere else, any intersection is a failure.
 */
const MAX_CREASE_INTERSECTIONS = 12;

async function boot(page: Page, errors: string[]) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?debug');
  await page.waitForFunction(() => 'gpu' in navigator && navigator.gpu !== undefined);
  await page.waitForFunction(() => (window as { __foldslop?: unknown }).__foldslop, null, {
    timeout: 60_000,
  });
}

async function attempt(
  page: Page,
  first: { level: string; mode: string } | null,
): Promise<Attempt> {
  return page.evaluate(async (first) => {
    const api = (window as unknown as { __foldslop: FoldslopApi }).__foldslop;
    if (first) await api.start(first.level, first.mode);
    else {
      await api.reset();
    }
    await api.autoFold();
    const r = await api.submit();
    return {
      quality: r.quality,
      medal: r.medal,
      valid: r.valid,
      reasons: [...r.reasons],
      intersections: await api.intersections(),
      outsideCrease: await api.intersections({ outsideCrease: true }),
      nan: await api.hasNaN(),
    };
  }, first);

  // Shape of the debug API used above (kept local: tests must not import app code).
  interface FoldslopApi {
    start(level: string, mode: string): Promise<unknown>;
    reset(): Promise<boolean>;
    autoFold(): Promise<unknown>;
    submit(): Promise<{ quality: number; medal: string; valid: boolean; reasons: string[] }>;
    intersections(opts?: { outsideCrease?: boolean }): Promise<number>;
    hasNaN(): Promise<boolean>;
  }
}

test('ten consecutive stable, scored attempts on the first level', async ({ page }) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  await boot(page, errors);
  await expect(page.getByRole('heading', { name: 'Fold Slop' })).toBeVisible();

  const results: Attempt[] = [];
  for (let i = 0; i < 10; i++) {
    const r = await attempt(page, i === 0 ? { level: 'first-fold', mode: 'challenge' } : null);
    results.push(r);
    console.info(`attempt ${i}: ${JSON.stringify(r)}`);
    expect.soft(r.nan, `attempt ${i} NaN`).toBe(false);
    expect.soft(r.outsideCrease, `attempt ${i} intersections outside crease`).toBe(0);
    expect
      .soft(r.intersections, `attempt ${i} crease intersections`)
      .toBeLessThanOrEqual(MAX_CREASE_INTERSECTIONS);
    expect.soft(r.valid, `attempt ${i} valid (${r.reasons.join(',')})`).toBe(true);
    expect.soft(r.quality, `attempt ${i} quality`).toBeGreaterThanOrEqual(60);
  }
  const sorted = results.map((r) => r.quality).sort((a, b) => a - b);
  expect(sorted[Math.floor(sorted.length / 2)]!, 'median quality').toBeGreaterThanOrEqual(75);
  // Best challenge result is saved as a personal best.
  const best = await page.evaluate(
    () =>
      (
        window as unknown as {
          __foldslop: { view(): { save: { bests: Record<string, unknown> } } };
        }
      ).__foldslop.view().save.bests['first-fold'],
  );
  expect(best).toBeTruthy();
  expect(errors).toEqual([]);
});

test('multi-step towel fold stays stable and scores', async ({ page }) => {
  test.setTimeout(400_000);
  const errors: string[] = [];
  await boot(page, errors);
  for (let i = 0; i < 4; i++) {
    const r = await attempt(page, i === 0 ? { level: 'hand-towel', mode: 'practice' } : null);
    console.info(`towel ${i}: ${JSON.stringify(r)}`);
    expect.soft(r.nan).toBe(false);
    expect.soft(r.outsideCrease, `towel ${i} intersections outside crease`).toBe(0);
    expect
      .soft(r.intersections, `towel ${i} crease intersections`)
      .toBeLessThanOrEqual(MAX_CREASE_INTERSECTIONS);
    expect.soft(r.valid).toBe(true);
  }
  expect(errors).toEqual([]);
});

test('an untouched garment is not scored as a fold', async ({ page }) => {
  const errors: string[] = [];
  await boot(page, errors);
  const r = await page.evaluate(async () => {
    const api = (
      window as unknown as { __foldslop: Record<string, (...a: unknown[]) => Promise<unknown>> }
    ).__foldslop;
    await api.start!('first-fold', 'practice');
    // Nudge it (submit needs the playing phase), then submit without folding.
    const g = api as unknown as {
      game: { session: { dispatch(c: unknown): boolean } };
    };
    g.game.session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: [0, 0.01, 0] });
    g.game.session.dispatch({ type: 'release', id: 'hand' });
    return (await api.submit!()) as { quality: number; reasons: string[]; medal: string };
  });
  expect(r.medal).toBe('none');
  expect(r.reasons).toContain('missing_fold');
  expect(errors).toEqual([]);
});

test('frame pacing while folding', async ({ page }) => {
  test.setTimeout(200_000);
  const errors: string[] = [];
  await boot(page, errors);
  const stats = await page.evaluate(async () => {
    const api = (
      window as unknown as {
        __foldslop: {
          start(l: string, m: string): Promise<unknown>;
          autoFold(): Promise<unknown>;
          resetFrameStats(): void;
          frameStats(): { p50: number; p95: number; p99: number; frames: number };
        };
      }
    ).__foldslop;
    await api.start('hand-towel', 'practice');
    await new Promise((r) => setTimeout(r, 1500));
    api.resetFrameStats();
    await api.autoFold();
    return api.frameStats();
  });
  console.info(`frame ms while folding: ${JSON.stringify(stats)}`);
  // Plan target: 60 FPS on RTX 3060-class, 30 FPS minimum. The median guards against
  // regressions; tails are reported, since they also reflect other GPU load on the machine.
  expect(stats.p50).toBeLessThan(1000 / 30);
  expect(errors).toEqual([]);
});
