import { defineConfig, devices } from '@playwright/test';

/**
 * Two projects:
 *  - smoke: runs in CI against the production build with the bundled Chromium.
 *    It does not rely on a GPU; WebGPU-dependent flows are checked for graceful fallback.
 *  - gpu: runs locally against installed Google Chrome with a real GPU. Exercises the
 *    cloth solver, picking and scoring end to end. Not run in standard CI.
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run preview',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    {
      name: 'smoke',
      testMatch: /.*\.smoke\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'gpu',
      testMatch: /.*\.gpu\.spec\.ts/,
      timeout: 180_000,
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
        viewport: { width: 1600, height: 900 },
        launchOptions: {
          args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'],
        },
      },
    },
  ],
});
