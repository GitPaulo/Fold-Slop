// Drives /spike.html in installed Chrome (real GPU) and reports stability + timing.
// Usage: node tools/bench/spike-bench.mjs [query]   (requires `npm run dev` running)
import { chromium } from '@playwright/test';

const query = process.argv[2] ?? '';
const headless = !process.argv.includes('--headed');
const browser = await chromium.launch({
  channel: 'chrome',
  headless,
  args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const logs = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') logs.push(`${m.type()}: ${m.text()}`);
});
page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
await page.goto(`http://localhost:5173/spike.html${query}`);
await page.waitForFunction(() => window.__spike, null, { timeout: 60_000 });
const info = await page.evaluate(() => ({ ...window.__spike, fns: undefined }));
if (info.error) {
  console.log('SPIKE ERROR', info.error, logs);
  await browser.close();
  process.exit(1);
}
console.log(
  'adapter',
  await page.evaluate(() => window.__spike.adapter()),
  'verts',
  info.vertexCount,
  'precision',
  info.precision,
);

const sleep = (ms) => page.waitForTimeout(ms);
// Let it settle, then measure idle.
await sleep(1500);
await page.evaluate(() => window.__spike.reset());
await sleep(2000);
console.log('idle', await page.evaluate(() => window.__spike.stats()));

// Picking test: project the cloth centre to screen and pick.
const [cx, cy] = await page.evaluate(() => window.__spike.project(0, 0.006, 0));
console.log(
  'pick centre ->',
  await page.evaluate(([x, y]) => window.__spike.pickAt(x, y), [cx, cy]),
);

const [sx, sz] = info.segments;
const W = 0.5,
  H = 0.35;
const idx = (i, j) => j * (sx + 1) + i;
// Fold in half: grab the two right corners one at a time? Use a single grab on the right edge middle
// carried over to the left edge, then lowered.
async function fold(run) {
  const vi = idx(sx, Math.round(sz / 2));
  const start = [W / 2, 0.006, 0];
  await page.evaluate(([v, p]) => window.__spike.grabVertex(v, p[0], p[1], p[2]), [vi, start]);
  const steps = Number(process.env.STEPS ?? 60);
  for (let k = 1; k <= steps; k++) {
    const t = k / steps;
    const x = W / 2 - W * t * 0.98;
    const y = 0.006 + Math.sin(Math.PI * t) * 0.12 + 0.01 * t;
    await page.evaluate(([x, y]) => window.__spike.move(x, y, 0), [x, y]);
    await sleep(16);
  }
  await page.evaluate(() => window.__spike.move(-0.24, 0.012, 0));
  await sleep(400);
  await page.evaluate(() => window.__spike.release());
  // Settle
  let speed = 1,
    waited = 0;
  while (waited < 6000) {
    await sleep(250);
    waited += 250;
    speed = await page.evaluate(() => window.__spike.maxSpeed());
    if (speed < 0.2) break;
  }
  const p = await page.evaluate(() => window.__spike.positions());
  let nan = false,
    minY = Infinity,
    maxY = -Infinity,
    minX = Infinity,
    maxX = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    if (!Number.isFinite(p[i]) || !Number.isFinite(p[i + 1])) nan = true;
    minY = Math.min(minY, p[i + 1]);
    maxY = Math.max(maxY, p[i + 1]);
    minX = Math.min(minX, p[i]);
    maxX = Math.max(maxX, p[i]);
  }
  const v = idx(sx, Math.round(sz / 2)) * 3,
    l = idx(0, Math.round(sz / 2)) * 3;
  const gap = Math.hypot(p[v] - p[l], p[v + 2] - p[l + 2]);
  const stats = await page.evaluate(() => window.__spike.stats());
  const diag = await page.evaluate(() => window.__spike.diagnostics());
  const ix = await page.evaluate(() => window.__spike.intersections());
  console.log(
    `run ${run}: settle ${waited}ms speed ${speed.toFixed(4)} nan ${nan} xspan ${(maxX - minX).toFixed(3)} ` +
      `y [${minY.toFixed(4)}, ${maxY.toFixed(4)}] edge-gap ${gap.toFixed(3)} frame p50/p95 ${stats.frameP50.toFixed(1)}/${stats.frameP95.toFixed(1)} ` +
      `work p95 ${stats.workP95.toFixed(2)} vt/ee ${diag.vt}/${diag.ee} diagNaN ${diag.nan} intersections ${ix}`,
  );
  return { ix, nan, xspan: maxX - minX, minY, gap, stats, diag };
}

const results = [];
const runs = Number(process.env.RUNS ?? 10);
for (let r = 1; r <= runs; r++) {
  await page.evaluate(() => window.__spike.reset());
  await sleep(1200);
  results.push(await fold(r));
}
const ok = results.every(
  (r) => !r.nan && !r.diag.nan && r.minY > -0.005 && r.xspan < 0.33 && r.ix === 0,
);
console.log('summary', {
  ok,
  maxIx: Math.max(...results.map((r) => r.ix)),
  folded: results.filter((r) => r.xspan < 0.33).length,
  runs,
});
if (logs.length) console.log('console:', logs.slice(0, 10));
await page.screenshot({ path: 'perf-results/spike.png' });
await browser.close();
