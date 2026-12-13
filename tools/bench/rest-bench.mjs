// Run against a production preview. Compare work per tick, since a static scene can still
// report excellent frame times while continuously redrawing the same pixels.
import { chromium } from '@playwright/test';

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.goto(new URL('?debug', process.env.BASE_URL ?? 'http://localhost:4173/').href);
  await page.waitForFunction(() => window.__foldslop, null, { timeout: 60_000 });

  const sample = () =>
    page.evaluate(async () => {
      const { stage, runtime } = window.__foldslop.game;
      const tick = () => new Promise(requestAnimationFrame);
      for (let i = 0; i < 20; i++) await tick();
      const queue = stage.device.queue;
      const submit = queue.submit;
      let submissions = 0;
      queue.submit = function (...args) {
        submissions++;
        return submit.apply(this, args);
      };
      try {
        const before = stage.renderer.info.render.calls;
        const start = runtime.simTime;
        for (let i = 0; i < 120; i++) await tick();
        return {
          renders: stage.renderer.info.render.calls - before,
          submissions,
          simulatedSeconds: runtime.simTime - start,
        };
      } finally {
        delete queue.submit;
      }
    });
  console.log('Menu, 120 ticks', await sample());
  const bundles = await page.evaluate(() => {
    const Catalog = window.__foldslop.game.content.constructor;
    const times = [];
    for (let i = 0; i < 7; i++) {
      const content = Catalog.load();
      const start = performance.now();
      for (const { id } of content.levels()) content.bundle(id);
      times.push(performance.now() - start);
    }
    return times.sort((a, b) => a - b)[3];
  });
  console.log('All level bundles, median ms', bundles);

  await page.evaluate(() => window.__foldslop.start('first-fold', 'challenge'));
  await page.mouse.move(800, 450);
  await page.waitForFunction(() => window.__foldslop.game.runtime.body.isSleeping, null, {
    timeout: 30_000,
  });
  console.log('Sleeping cloth under pointer, 120 ticks', await sample());
} finally {
  await browser.close();
}
