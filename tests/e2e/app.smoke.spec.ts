/**
 * GPU-free smoke checks (run in CI with bundled Chromium against the production build).
 * The cloth needs WebGPU, so here we check the app boots cleanly and degrades gracefully.
 */
import { expect, test } from '@playwright/test';

test('boots without page errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  // Either the game reached its first screen or it explained why it cannot run.
  await expect(page.getByRole('heading', { name: /Fold Slop|can't run/i }).first()).toBeVisible({
    timeout: 30_000,
  });
  expect(errors).toEqual([]);
});

test('explains when WebGPU is unavailable', async ({ page }) => {
  await page.goto('/?forceNoWebGPU');
  await expect(page.getByTestId('unsupported')).toBeVisible();
  await expect(page.getByText(/WebGPU/).first()).toBeVisible();
});

test('explains when the browser has no navigator.gpu at all', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true });
  });
  await page.goto('/');
  await expect(page.getByTestId('unsupported')).toBeVisible();
});
