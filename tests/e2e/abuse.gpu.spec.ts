/**
 * Real-GPU robustness checks from the plan's validation checklist: hostile and high-speed hand
 * input, pointer loss, repeated resets and resets racing the settle check. Every scenario ends
 * by proving the game still plays normally (a clean fold scores).
 */
import { expect, test, type Page } from '@playwright/test';

type V3 = [number, number, number];

// Shape of the debug API used here (kept local: tests must not import app code).
interface FoldslopApi {
  game: {
    session: {
      dispatch(cmd: unknown): boolean;
      exitToMenu(): void;
      getView(): { phase: string; handles: string[]; result: unknown };
    };
    stage: {
      camera: { position: { clone(): { set(x: number, y: number, z: number): Projectable } } };
    };
  };
  view(): { phase: string; handles: string[] };
  start(level: string, mode: string): Promise<unknown>;
  reset(): Promise<boolean>;
  autoFold(): Promise<unknown>;
  submit(): Promise<{ quality: number; valid: boolean; reasons: string[] }>;
  intersections(opts?: { outsideCrease?: boolean }): Promise<number>;
  hasNaN(): Promise<boolean>;
  snapshot(): Promise<{ positions: Float32Array }>;
  info(): { simTime: number; generation: number };
}
interface Projectable {
  project(camera: unknown): { x: number; y: number };
}
declare global {
  interface Window {
    __foldslop: FoldslopApi;
  }
}

const LEVEL = 'hand-towel';

async function boot(page: Page, errors: string[]) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?debug');
  await page.waitForFunction(() => window.__foldslop, null, { timeout: 60_000 });
  await page.evaluate((level) => window.__foldslop.start(level, 'practice'), LEVEL);
}

/** Wait for `seconds` of simulated time (the cloth's own clock), capped at 20 s wall time. */
async function simWait(page: Page, seconds: number) {
  await page.evaluate(async (s) => {
    const api = window.__foldslop;
    const end = api.info().simTime + s;
    const t0 = performance.now();
    while (api.info().simTime < end && performance.now() - t0 < 20_000)
      await new Promise(requestAnimationFrame);
  }, seconds);
}

/** After any abuse: reset, then a normal fold must still score. */
async function provesRecovery(page: Page) {
  const r = await page.evaluate(async () => {
    const api = window.__foldslop;
    await api.reset();
    const flat = {
      nan: await api.hasNaN(),
      intersections: await api.intersections(),
      phase: api.view().phase,
    };
    await api.autoFold();
    const score = await api.submit();
    return {
      flat,
      valid: score.valid,
      quality: score.quality,
      reasons: score.reasons,
      outside: await api.intersections({ outsideCrease: true }),
    };
  });
  console.info(`recovery: ${JSON.stringify(r)}`);
  expect(r.flat).toEqual({ nan: false, intersections: 0, phase: 'ready' });
  expect(r.valid, r.reasons.join(',')).toBe(true);
  expect(r.quality).toBeGreaterThanOrEqual(60);
  expect(r.outside).toBe(0);
}

test('hostile and high-speed hand targets never poison the cloth', async ({ page }) => {
  const errors: string[] = [];
  await boot(page, errors);
  await page.evaluate(async () => {
    const api = window.__foldslop;
    const s = api.game.session;
    const frame = () => new Promise(requestAnimationFrame);
    // Impossible grabs: the runtime ignores them.
    for (const v of [-1, 1e9, 1.5, NaN]) {
      s.dispatch({ type: 'grab', id: 'hand', vertex: v, target: [0, 0.1, 0] });
      s.dispatch({ type: 'move', id: 'hand', target: [0.2, 0.2, 0.2] });
      s.dispatch({ type: 'release', id: 'hand' });
    }
    // A real grab fed non-finite and absurd targets.
    s.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: [NaN, NaN, NaN] });
    const bad: V3[] = [
      [NaN, 0.1, 0],
      [0, Infinity, 0],
      [-Infinity, 0, 0],
      [1e9, 1e9, -1e9],
      [0, -5, 0],
    ];
    for (const t of bad) {
      s.dispatch({ type: 'move', id: 'hand', target: t });
      await frame();
    }
    // High-speed drag: whip between opposite table corners every frame, then drop from height.
    for (let i = 0; i < 60; i++) {
      s.dispatch({
        type: 'move',
        id: 'hand',
        target: i % 2 ? [0.6, 0.5, 0.4] : [-0.6, 0.02, -0.4],
      });
      await frame();
    }
    s.dispatch({ type: 'move', id: 'hand', target: [0, 0.6, 0] });
    for (let i = 0; i < 90; i++) await frame();
    s.dispatch({ type: 'release', id: 'hand' });
  });
  await simWait(page, 1.5);
  const after = await page.evaluate(async () => {
    const api = window.__foldslop;
    const { positions } = await api.snapshot();
    let minY = Infinity;
    for (let i = 1; i < positions.length; i += 3) minY = Math.min(minY, positions[i]!);
    return { nan: await api.hasNaN(), minY, handles: api.view().handles };
  });
  console.info(`after abuse: ${JSON.stringify(after)}`);
  expect(after.nan).toBe(false);
  expect(after.handles).toEqual([]);
  // Dropped onto the table, not through it.
  expect(after.minY).toBeGreaterThan(-0.01);
  await provesRecovery(page);
  expect(errors).toEqual([]);
});

test('a fast real-pointer drag, then lost focus or a hidden tab, always lets go', async ({
  page,
}) => {
  const errors: string[] = [];
  await boot(page, errors);
  const clothOnScreen = async () =>
    page.evaluate(async () => {
      const api = window.__foldslop;
      const { positions } = await api.snapshot();
      let x = 0;
      let y = 0;
      let z = 0;
      const n = positions.length / 3;
      for (let i = 0; i < positions.length; i += 3) {
        x += positions[i]!;
        y += positions[i + 1]!;
        z += positions[i + 2]!;
      }
      const cam = api.game.stage.camera;
      const p = cam.position
        .clone()
        .set(x / n, y / n, z / n)
        .project(cam);
      const r = document.querySelector('canvas.stage-canvas')!.getBoundingClientRect();
      return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
    });
  const handles = () => page.evaluate(() => window.__foldslop.view().handles);
  const lose = {
    blur: () => page.evaluate(() => window.dispatchEvent(new Event('blur'))),
    hidden: () =>
      page.evaluate(() => {
        // The input controller and the pause handler both observe document.hidden.
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        // Restore, as when the player comes back to the tab.
        delete (document as { hidden?: boolean }).hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      }),
  };
  for (const [name, loseInput] of Object.entries(lose)) {
    const at = await clothOnScreen();
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    expect(await handles(), `${name}: pointer-down on the cloth grabs it`).toEqual(['hand']);
    // A flick across the whole viewport in one event, then back.
    await page.mouse.move(5, 5, { steps: 1 });
    await page.mouse.move(1595, 895, { steps: 1 });
    await loseInput();
    expect(await handles(), `${name}: losing input releases the cloth`).toEqual([]);
    await page.mouse.up();
    if (name === 'hidden') await page.getByRole('button', { name: 'Resume' }).click();
    await simWait(page, 1);
    expect(await page.evaluate(() => window.__foldslop.hasNaN())).toBe(false);
  }
  await provesRecovery(page);
  expect(errors).toEqual([]);
});

test('rapid resets, and resets racing the settle check, never leak a stale result', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  await boot(page, errors);
  const r = await page.evaluate(async (level) => {
    const api = window.__foldslop;
    const s = api.game.session;
    const frame = () => new Promise(requestAnimationFrame);
    // 25 resets mid-grab, a few frames apart.
    for (let i = 0; i < 25; i++) {
      s.dispatch({ type: 'grab', id: 'hand', vertex: i * 7, target: [0, 0.15, 0] });
      for (let k = 0; k < 3 + (i % 5); k++) await frame();
      s.dispatch({ type: 'reset' });
      await frame();
    }
    const afterResets = s.getView().phase;
    // Reset while the settle check runs: the stale check must not score the new attempt.
    await api.autoFold();
    s.dispatch({ type: 'submit' });
    await new Promise((res) => setTimeout(res, 150));
    const duringSettle = s.getView().phase;
    s.dispatch({ type: 'reset' });
    await new Promise((res) => setTimeout(res, 4000));
    const afterRace = { phase: s.getView().phase, result: s.getView().result };
    // Leave for the menu while settling, then start again.
    await api.autoFold();
    s.dispatch({ type: 'submit' });
    await new Promise((res) => setTimeout(res, 150));
    s.exitToMenu();
    await new Promise((res) => setTimeout(res, 4000));
    const afterExit = s.getView().phase;
    await api.start(level, 'practice');
    return {
      afterResets,
      duringSettle,
      afterRace,
      afterExit,
      restarted: s.getView().phase,
      nan: await api.hasNaN(),
      intersections: await api.intersections(),
    };
  }, LEVEL);
  console.info(`resets: ${JSON.stringify(r)}`);
  expect(r.afterResets).toBe('ready');
  expect(r.duringSettle).toBe('settling');
  expect(r.afterRace).toEqual({ phase: 'ready', result: null });
  expect(r.afterExit).toBe('idle');
  expect(r.restarted).toBe('ready');
  expect(r.nan).toBe(false);
  expect(r.intersections).toBe(0);
  await provesRecovery(page);
  expect(errors).toEqual([]);
});
