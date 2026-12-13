/**
 * Real-GPU checks of the UI's edge cases: what happens with held keys, pausing, leaving the
 * tab, locked levels and keyboard navigation. Local only (`npm run test:gpu`).
 * Folding itself is scripted through the `?debug` API; everything else goes through the UI.
 */
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page, errors: string[]) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('fs-kept')) localStorage.clear();
  });
  await page.goto('/?debug');
  await page.waitForFunction(() => (window as { __foldslop?: unknown }).__foldslop, null, {
    timeout: 60_000,
  });
}

/** Run code against the debug API (`api`) in the page. */
const run = <T>(page: Page, body: string) =>
  page.evaluate(`(async () => { const api = window.__foldslop; ${body} })()`) as Promise<T>;

const phase = (page: Page) => run<string>(page, 'return api.view().phase;');
const paused = (page: Page) => run<boolean>(page, 'return api.view().paused;');

/** Synthetic key events (Playwright can't send auto-repeat). */
const key = (page: Page, code: string, opts: { repeat?: boolean; type?: string } = {}) =>
  page.evaluate(
    ([code, repeat, type]) =>
      window.dispatchEvent(
        new KeyboardEvent(type as string, {
          code: code as string,
          key: code as string,
          repeat: !!repeat,
          bubbles: true,
        }),
      ),
    [code, opts.repeat ?? false, opts.type ?? 'keydown'] as const,
  );

test('menu leads with the lesson, then with Continue', async ({ page }) => {
  const errors: string[] = [];
  await boot(page, errors);
  const play = page.getByRole('button', { name: /^Play/ });
  await expect(play).toBeFocused();
  await expect(page.getByRole('button', { name: 'Levels' })).toHaveCount(0);

  // H opens How to play; Esc closes it and stays on the menu.
  await page.keyboard.press('h');
  await expect(page.getByRole('dialog', { name: 'How to play' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'How to play' })).toHaveCount(0);
  await expect(play).toBeVisible();

  // Earn a medal on the first level, then come back to the menu.
  await run(
    page,
    `await api.start('first-fold', 'challenge'); await api.autoFold(); await api.submit();`,
  );
  // The result takes input once it has focused its main action.
  await expect(page.getByTestId('next-level')).toBeFocused();
  await page.keyboard.press('Escape'); // → Levels
  await expect(page.getByRole('group', { name: 'Challenge medals' })).toContainText(
    /^1 of \d+ medals/,
  );
  await expect(
    page.getByRole('list', { name: 'Medal thresholds' }).locator('[aria-current]'),
  ).toHaveCount(1);
  await page.keyboard.press('Escape'); // → menu
  await expect(page.getByRole('button', { name: /^Continue/ })).toBeFocused();
  await expect(page.getByRole('button', { name: /^Continue/ })).toContainText('Pocket square');
  expect(errors).toEqual([]);
});

test('level select: every level in view, keyboard moves, locked levels stay shut', async ({
  page,
}) => {
  const errors: string[] = [];
  await boot(page, errors);
  await page.getByRole('button', { name: 'Practice' }).click();
  await expect(page.getByRole('radio', { name: 'Practice' })).toHaveAttribute(
    'aria-checked',
    'true',
  );

  // No scrolling: every tag is inside the viewport.
  const tags = page.locator('[data-testid^="level-"]');
  const n = await tags.count();
  expect(n).toBeGreaterThan(10);
  for (let i = 0; i < n; i++) await expect(tags.nth(i)).toBeInViewport({ ratio: 1 });

  await page.getByRole('radio', { name: 'Challenge' }).click();
  const selected = () =>
    page.locator('[data-testid^="level-"][aria-checked="true"]').getAttribute('data-level');
  await page.keyboard.press('Home');
  expect(await selected()).toBe('first-fold');
  await page.keyboard.press('ArrowRight');
  expect(await selected()).toBe('pocket-square');
  await page.keyboard.press('ArrowDown');
  const below = await selected();
  expect(below).not.toBe('pocket-square');
  await page.keyboard.press('ArrowUp');
  expect(await selected()).toBe('pocket-square');

  // Locked: Enter and double-click do nothing; the button says why.
  await expect(page.getByText(/Get a medal on .* to open/)).toBeVisible();
  await page.keyboard.press('Enter');
  await page.getByTestId('level-pocket-square').dblclick();
  expect(await phase(page)).toBe('idle');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Fold Slop' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('pause: Esc toggles, cloth is dropped, folding is blocked, leaving the tab pauses', async ({
  page,
}) => {
  const errors: string[] = [];
  await boot(page, errors);
  await run(page, `await api.start('hand-towel', 'practice');`);
  await expect(page.getByTestId('submit')).toBeVisible();

  // Grab, then pause: the hand lets go and Done folding is unavailable.
  await run(
    page,
    `api.game.session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: [0, 0.1, 0] });`,
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  expect(await run<number>(page, 'return api.view().handles.length;')).toBe(0);
  expect(await run<boolean>(page, `return api.game.session.dispatch({ type: 'submit' });`)).toBe(
    false,
  );
  await expect(page.getByRole('button', { name: 'Resume' })).toBeFocused();

  // A held Esc must not flicker pause on and off.
  await key(page, 'Escape', { repeat: true });
  expect(await paused(page)).toBe(true);
  await page.keyboard.press('Escape');
  expect(await paused(page)).toBe(false);

  // Hiding the tab pauses.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await paused(page)).toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  });
  await page.getByRole('button', { name: 'Resume' }).click();

  // Start over from the pause menu resumes into a fresh attempt.
  await page.keyboard.press('Escape');
  await page
    .getByRole('dialog', { name: 'Paused' })
    .getByRole('button', { name: 'Start over' })
    .click();
  expect(await run(page, 'return { phase: api.view().phase, paused: api.view().paused };')).toEqual(
    {
      phase: 'ready',
      paused: false,
    },
  );
  expect(errors).toEqual([]);
});

test('start over needs a hold on R; a tap does nothing', async ({ page }) => {
  const errors: string[] = [];
  await boot(page, errors);
  await run(page, `await api.start('first-fold', 'practice');`);
  await run(
    page,
    `api.game.session.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: [0, 0.1, 0] }); api.game.session.dispatch({ type: 'release', id: 'hand' });`,
  );
  expect(await phase(page)).toBe('playing');
  await page.keyboard.press('r');
  expect(await phase(page)).toBe('playing');
  await page.keyboard.down('r');
  await page.waitForTimeout(700);
  await page.keyboard.up('r');
  expect(await phase(page)).toBe('ready');
  expect(errors).toEqual([]);
});

test('results: a held Enter cannot skip it; shortcuts work; time and medal shown', async ({
  page,
}) => {
  const errors: string[] = [];
  await boot(page, errors);
  await run(
    page,
    `await api.start('first-fold', 'challenge'); await api.autoFold(); await api.submit();`,
  );
  const results = page.getByTestId('results');
  await expect(results).toBeVisible();

  // Key repeat from a held Enter is ignored.
  for (let i = 0; i < 5; i++) await key(page, 'Enter', { repeat: true });
  await expect(results).toBeVisible();
  await expect(results).toHaveAttribute('data-outcome', 'medal');
  await expect(page.getByText('New best')).toBeVisible();
  await expect(page.getByTestId('next-level')).toBeFocused();

  // R tries again straight away on the result.
  await page.keyboard.press('r');
  await expect.poll(() => phase(page)).toBe('ready');

  // An unfinished fold: Try again leads, no "New best".
  await run(
    page,
    `const s = api.game.session; s.dispatch({ type: 'grab', id: 'hand', vertex: 0, target: [0, 0.01, 0] }); s.dispatch({ type: 'release', id: 'hand' }); await api.submit();`,
  );
  await expect(results).toHaveAttribute('data-outcome', 'miss');
  await expect(page.getByText('New best')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Try again/ })).toBeFocused();

  // Esc goes to Levels with this level selected.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('level-first-fold')).toHaveAttribute('aria-checked', 'true');
  expect(errors).toEqual([]);
});

test('look around keeps the table centred, even when interrupting the return home', async ({
  page,
}) => {
  const errors: string[] = [];
  await boot(page, errors);
  await run(page, `await api.start('first-fold', 'practice');`);
  const look = page.getByRole('button', { name: /Look around/ });
  await look.click();
  await expect(look).toHaveAttribute('aria-pressed', 'true');
  const centreError = () =>
    run<number>(
      page,
      `
      const { camera } = api.game.stage;
      camera.updateMatrixWorld();
      const centre = camera.position.clone().set(0, 0, 0).project(camera);
      return Math.hypot(centre.x, centre.y);
    `,
    );
  expect(await centreError()).toBeLessThan(1e-5);
  await page.mouse.move(800, 450);
  await page.mouse.down();
  await page.mouse.move(1130, 330, { steps: 5 });
  await page.mouse.up();
  await page.mouse.wheel(0, 400);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(1000, 420);
  await page.mouse.up({ button: 'right' });
  expect(await centreError()).toBeLessThan(1e-5);

  const drift = await run<number>(
    page,
    `
    const { stage } = api.game;
    stage.setOrbit(false);
    stage.setOrbit(true);
    const start = stage.camera.position.clone();
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
    return stage.camera.position.distanceTo(start);
  `,
  );
  expect(drift).toBeLessThan(1e-5);
  expect(await centreError()).toBeLessThan(1e-5);
  expect(errors).toEqual([]);
});

test('look around is off while holding cloth', async ({ page }) => {
  const errors: string[] = [];
  await boot(page, errors);
  await run(page, `await api.start('first-fold', 'practice');`);
  const look = page.getByRole('button', { name: /Look around/ });
  await expect(look).toBeEnabled();
  await run(
    page,
    `api.game.session.dispatch({ type: 'grab', id: 'pin-0', vertex: 0, target: [0, 0.01, 0] });`,
  );
  await expect(look).toBeDisabled();
  await page.keyboard.press('c');
  expect(await run<boolean>(page, 'return api.game.stage.orbiting;')).toBe(false);
  expect(errors).toEqual([]);
});

test('shortcut hints survive input changes and honour saved preferences', async ({ page }) => {
  const errors: string[] = [];
  await boot(page, errors);
  const play = page.getByRole('button', { name: /^Play/ });
  await expect(play.locator('kbd')).toHaveText('Enter');
  await page.keyboard.press('Tab');
  await play.hover();
  await expect(play.locator('kbd')).toHaveText('Enter');

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('switch', { name: 'Show keyboard shortcuts' }).click();
  await page.getByRole('switch', { name: 'Hover and click sounds' }).click();
  await page.getByRole('switch', { name: 'Show the fold guide in practice' }).click();
  await page.getByRole('slider', { name: 'Menu music' }).press('Home');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('button kbd')).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem('fs-kept', 'yes'));
  await page.reload();
  await expect(play).toBeVisible({ timeout: 30000 });
  await expect(page.locator('button kbd')).toHaveCount(0);
  // Hints can be hidden without disabling shortcuts or removing the help reference.
  await page.keyboard.press('h');
  await expect(page.getByRole('dialog').getByText('Enter')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.keyboard.press('s');
  await expect(page.getByRole('slider', { name: 'Menu music' })).toHaveAttribute(
    'aria-valuenow',
    '0',
  );
  await expect(page.getByRole('switch', { name: 'Hover and click sounds' })).not.toBeChecked();
  await page.getByRole('switch', { name: 'Show keyboard shortcuts' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(play.locator('kbd')).toBeVisible();
  await page.getByRole('button', { name: 'Practice' }).click();
  await expect(page.getByText(/fold guide is off/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('resting cloth stops drawing, keeps time and reacts to hover and grab', async ({ page }) => {
  const errors: string[] = [];
  await boot(page, errors);
  await run(page, "await api.start('first-fold','challenge');");
  const calls = () => run<number>(page, 'return api.game.stage.renderer.info.render.calls;');
  // Wait for the solver's own sleep decision and the final GPU readback.
  await expect
    .poll(
      async () =>
        run<boolean>(
          page,
          `
    const { stage, runtime } = api.game;
    const before = stage.renderer.info.render.calls;
    const time = runtime.simTime;
    for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame);
    return runtime.simTime > time && before === stage.renderer.info.render.calls;
  `,
        ),
      { timeout: 30000 },
    )
    .toBe(true);
  expect(
    await run(
      page,
      `
    const proxy = api.game.runtime.checkpoint();
    const { positions } = await api.snapshot();
    return positions.every((p, i) => p === proxy[i]);
  `,
    ),
  ).toBe(true);
  const idle = await calls();
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  await expect.poll(calls).toBeGreaterThan(idle);
  expect(await run(page, 'return api.game.input.getView().hovering;')).toBe(true);
  const hover = await calls();
  await page.mouse.down();
  await expect.poll(calls).toBeGreaterThan(hover);
  expect(await run(page, 'return api.view().handles;')).toEqual(['hand']);
  await page.mouse.up();
  expect(errors).toEqual([]);
});

test('a mouse grab still releases after lifting with E', async ({ page }) => {
  const errors: string[] = [];
  await boot(page, errors);
  await run(page, "await api.start('first-fold','challenge');");
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.down();
  await expect(page.getByRole('meter', { name: 'Lift' })).toBeVisible();
  await page.keyboard.down('e');
  await expect
    .poll(() => run<number>(page, 'return api.game.input.getView().lift;'))
    .toBeGreaterThan(0.08);
  await page.keyboard.up('e');
  await page.mouse.up();
  await expect(page.getByRole('meter', { name: 'Lift' })).toHaveCount(0);
  await expect(page.getByTestId('tutorial')).toContainText('Match the edges');
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(page.getByTestId('tutorial')).toContainText('Done folding');
  expect(errors).toEqual([]);
});

test('four-step diagrams fit and the first hoodie grab clears the goal at 720p', async ({
  page,
}) => {
  const errors: string[] = [];
  await page.setViewportSize({ width: 1280, height: 720 });
  await boot(page, errors);
  await page.getByRole('button', { name: 'Practice' }).click();
  for (const level of ['polo', 'hoodie']) {
    await page.getByTestId('level-' + level).click();
    const panel = page.locator('[aria-labelledby="level-name"]');
    await expect(panel.getByRole('img', { name: /How to fold/ })).toBeVisible();
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  }
  await expect(page.getByRole('button', { name: 'Play Hoodie' })).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Play Hoodie' }).click();
  await expect(page.getByTestId('hud-title')).toHaveText('Hoodie', { timeout: 30000 });
  // Probe a point just inside the top edge, accounting for the random practice pose.
  const tip = await run<{ x: number; y: number }>(
    page,
    `
    const {stage,runtime,session}=api.game;
    let top={x:0,y:innerHeight};
    for(let i=0;i<session.currentBundle().geometry.vertexCount;i++){
      const p=runtime.vertexPosition(i).project(stage.camera);
      const y=(1-p.y)*innerHeight/2;
      if(y<top.y) top={x:(1+p.x)*innerWidth/2,y};
    }
    return top;
  `,
  );
  const goal = await page.getByRole('region', { name: 'Goal' }).boundingBox();
  expect(goal!.y + goal!.height).toBeLessThan(tip.y);
  await page.mouse.move(tip.x, tip.y + 9);
  await page.mouse.down();
  await expect(page.getByRole('meter', { name: 'Lift' })).toBeVisible();
  await page.mouse.up();
  expect(errors).toEqual([]);
});

test('menu audio loops, respects mute and stops for gameplay', async ({ page }) => {
  const errors: string[] = [];
  // Observe the browser's actual player and effects without replacing audio playback.
  await page.addInitScript(() => {
    const createSource = AudioContext.prototype.createMediaElementSource;
    AudioContext.prototype.createMediaElementSource = function (element) {
      element.hidden = true;
      document.body.append(element);
      return createSource.call(this, element);
    };
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when) {
      const root = document.documentElement;
      root.dataset.tones = String(Number(root.dataset.tones ?? 0) + 1);
      start.call(this, when);
    };
  });
  await boot(page, errors);
  await page.mouse.click(20, 200);
  const music = page.locator('audio');
  const tones = () => page.evaluate(() => Number(document.documentElement.dataset.tones ?? 0));
  await expect(music).toHaveCount(1);
  await expect(music).toHaveJSProperty('loop', true);
  await expect
    .poll(() => music.evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeGreaterThan(0);

  const settings = page.getByRole('button', { name: 'Settings' });
  const before = await tones();
  await settings.hover();
  await expect.poll(tones).toBeGreaterThan(before);
  const hovered = await tones();
  await settings.click();
  await expect.poll(tones).toBeGreaterThan(hovered);
  const mute = page.getByRole('switch', { name: 'Mute all sound' });
  await mute.click();
  await expect(music).toHaveJSProperty('paused', true);
  await mute.click();
  await expect(music).toHaveJSProperty('paused', false);
  await page.getByRole('switch', { name: 'Hover and click sounds' }).click();
  const disabled = await tones();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Practice' }).click();
  await expect(music).toHaveJSProperty('paused', false);
  expect(await tones()).toBe(disabled);

  await page.getByRole('button', { name: 'Play First fold' }).click();
  await expect(music).toHaveJSProperty('paused', true);
  await expect(page.getByTestId('hud-title')).toBeVisible({ timeout: 30000 });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Back to levels' }).click();
  await expect(music).toHaveJSProperty('paused', false);
  expect(errors).toEqual([]);
});
