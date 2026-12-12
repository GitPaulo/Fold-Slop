// Drive the real game in Chrome with WebGPU: start a level, auto-fold, submit, report.
// Usage: node tools/bench/game-probe.mjs [levelId] [runs]   (dev server on :5173 or BASE_URL)
// Env: SNAP_DIR=dir  → also write each submitted snapshot as JSON (scoring calibration fixtures).
//      MODE=practice, HEADED=1, SHOTS=0 to skip screenshots.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const level = process.argv[2] ?? 'first-fold';
const runs = Number(process.argv[3] ?? 1);
const base = process.env.BASE_URL ?? 'http://localhost:5173/';
const mode = process.env.MODE ?? 'challenge';
const shots = process.env.SHOTS !== '0';
mkdirSync('perf-results', { recursive: true });
if (process.env.SNAP_DIR) mkdirSync(process.env.SNAP_DIR, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: !process.env.HEADED,
  args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
await page.goto(`${base}?debug`);
try {
  await page.waitForFunction(() => window.__foldslop, null, { timeout: 60000 });
} catch (e) {
  await page.screenshot({ path: 'perf-results/probe-fail.png' });
  console.log('boot failed:', e.message, '\n', errors.join('\n'));
  console.log(await page.evaluate(() => document.body.innerText.slice(0, 1500)));
  await browser.close();
  process.exit(1);
}
if (process.env.QUALITY)
  await page.evaluate((q) => window.__foldslop.setQuality(q), process.env.QUALITY);
const fs = () => page.evaluate(() => window.__foldslop.frameStats());
const resetFs = () => page.evaluate(() => window.__foldslop.resetFrameStats());
const pause = (ms) => page.waitForTimeout(ms);

await resetFs();
await pause(2000);
console.log('frames menu', await fs());
if (shots) await page.screenshot({ path: 'perf-results/probe-menu.png' });

let failures = 0;
for (let i = 0; i < runs; i++) {
  const t0 = Date.now();
  await page.evaluate(([l, m]) => window.__foldslop.start(l, m), [level, mode]);
  await resetFs();
  await pause(1500);
  const fIdle = await fs();
  if (i === 0 && shots) await page.screenshot({ path: 'perf-results/probe-start.png' });
  await resetFs();
  const log = await page.evaluate(
    (check) => window.__foldslop.autoFold({ check }),
    !!process.env.CHECK,
  );
  const fFold = await fs();
  if (shots) await page.screenshot({ path: `perf-results/probe-${level}-${i}.png` });
  await resetFs();
  const result = await page.evaluate(() => window.__foldslop.submit());
  const fSettle = await fs();
  const snap = await page.evaluate(async () => {
    const s = await window.__foldslop.snapshot();
    return {
      positions: Array.from(s.positions, (x) => Math.round(x * 1e5) / 1e5),
      motion: s.motion,
    };
  });
  const ix = await page.evaluate(() => window.__foldslop.intersections());
  const ixOut = await page.evaluate(() => window.__foldslop.intersections({ outsideCrease: true }));
  const nan = snap.positions.some((x) => !Number.isFinite(x));
  if (i === 0 && shots) await page.screenshot({ path: 'perf-results/probe-result.png' });
  if (process.env.SNAP_DIR)
    writeFileSync(
      join(process.env.SNAP_DIR, `${level}-${i}.json`),
      JSON.stringify({ level, run: i, quality: result?.quality, ...snap }),
    );
  // Same rule as the GPU e2e: none outside the crease band, at most 12 inside it (ADR 0002).
  if (!result?.valid || nan || ixOut > 0 || ix > 12) failures++;
  const r = (f) => `${f.p50.toFixed(1)}/${f.p95.toFixed(1)}/${f.p99.toFixed(1)} n${f.frames}`;
  console.log(
    JSON.stringify({
      run: i,
      ms: Date.now() - t0,
      quality: result?.quality,
      medal: result?.medal,
      valid: result?.valid,
      reasons: result?.reasons,
      metrics: Object.fromEntries(
        Object.entries(result?.metrics ?? {}).map(([k, v]) => [k, Math.round(v * 1000) / 1000]),
      ),
      steps: result?.steps?.map((s) => `${s.status}:${s.score.toFixed(2)}`),
      variant: result?.variant,
      intersections: ix,
      outsideCrease: ixOut,
      nan,
      plan: log.map((p) => `${p.step}:v${p.vertex}+${p.tidies}[${p.intersections}]`).join(' '),
      frames: { idle: r(fIdle), fold: r(fFold), settle: r(fSettle) },
    }),
  );
}
console.log('info', await page.evaluate(() => window.__foldslop.info()));
console.log(
  'diagnostics',
  JSON.stringify(await page.evaluate(() => window.__foldslop.diagnostics())),
);
const notable = errors.filter(
  (e) => !e.includes('powerPreference') && !e.includes('PCFSoftShadowMap'),
);
console.log('console:', notable.slice(0, 20).join('\n') || 'clean');
console.log(`failures: ${failures}/${runs}`);
await browser.close();
process.exit(failures ? 1 : 0);
