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
