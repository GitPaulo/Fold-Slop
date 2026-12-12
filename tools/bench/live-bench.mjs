import { chromium } from '@playwright/test';
const headed = process.argv.includes('--headed');
const browser = await chromium.launch({
  channel: 'chrome',
  headless: !headed,
  args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const S = (ms) => page.waitForTimeout(ms);
for (const c of process.argv.slice(2).filter((a) => !a.startsWith('--'))) {
  await page.goto('http://localhost:5173/spike.html?' + c);
  await page.waitForFunction(() => window.__spike?.ready, null, { timeout: 60000 });
  await S(1500);
  const flat = await page.evaluate(() => window.__spike.live(2500));
  const [sx, sz] = await page.evaluate(() => window.__spike.segments);
  const vi = Math.round(sz / 2) * (sx + 1) + sx;
  await page.evaluate(([v]) => window.__spike.grabVertex(v, 0.25, 0.006, 0), [vi]);
  const dragP = page.evaluate(() => window.__spike.live(1500));
  for (let k = 1; k <= 60; k++) {
    const t = k / 60;
    await page.evaluate(
      ([x, y]) => window.__spike.move(x, y, 0),
      [0.25 - 0.49 * t, 0.006 + Math.sin(Math.PI * t) * 0.12 + 0.01 * t],
    );
    await S(16);
  }
  const drag = await dragP;
  await page.evaluate(() => window.__spike.release());
  await S(2000);
  const folded = await page.evaluate(() => window.__spike.live(2500));
  const ix = await page.evaluate(() => window.__spike.intersections());
  const f = (o) =>
    `p50 ${o.p50.toFixed(1)} p95 ${o.p95.toFixed(1)} p99 ${o.p99.toFixed(1)} rtf ${o.rtf.toFixed(2)}`;
  console.log(
    c.padEnd(62),
    '| flat',
    f(flat),
    '| drag',
    f(drag),
    '| folded',
    f(folded),
    '| ix',
    ix,
  );
}
await browser.close();
