# Fold Slop development guide

[AI disclosure and credits](credits.md)

## Run locally

Use [Node.js 22.12 or later](../package.json). [CI](../.github/workflows/ci.yml) uses the major version in
[.nvmrc](../.nvmrc). Run commands from the repository root.

```sh
npm ci
npm run dev
```

Open [the game](http://localhost:5173/) in desktop Chrome or Edge with WebGPU and hardware
acceleration enabled. Run `npm run test:watch` in another terminal for feedback while editing.

## Find the right code

| Task                                                | Start here                                                                                        |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Trace a fold from input to results                  | [Game architecture](adr/0001-architecture.md)                                                     |
| Change screens, shortcuts or styling                | [Overlay](../src/ui/Overlay.tsx), [hotkeys](../src/ui/useHotkeys.ts), [theme](../src/ui/theme.ts) |
| Add a level or capture a scoring fixture            | [Garments and levels](garments.md)                                                                |
| Tune cloth motion or investigate slow frames        | [Solver settings](adr/0002-solver-configuration.md), [original GPU measurements](spike-m0.md)     |
| Change scores or medals                             | [Scoring rules and calibration](adr/0003-scoring-calibration.md)                                  |
| Investigate device loss or duplicate initialisation | [GPU lifecycle](adr/0004-gpu-lifecycle.md)                                                        |

## Check a change

| Command            | Coverage                                                                              |
| ------------------ | ------------------------------------------------------------------------------------- |
| `npm test`         | Unit and content tests, including recorded folds. No GPU required.                    |
| `npm run build`    | TypeScript checks and production build in `dist/`.                                    |
| `npm run test:e2e` | Chromium smoke tests for startup and the unsupported browser screen.                  |
| `npm run test:gpu` | Real cloth simulation and UI tests in installed Google Chrome. Requires a GPU.        |
| `npm run verify`   | Lint, formatting, types, unit tests, build and smoke tests. GPU tests run separately. |

Install Playwright's Chromium once before running smoke tests or `verify`.

```sh
npx playwright install chromium
npm run verify
```

Both [Playwright projects](../playwright.config.ts) serve the production build on port 4173.
Run `npm run build` after edits before invoking either suite directly. To inspect that build
manually, run `npm run preview` and open [the preview](http://localhost:4173/).

To measure idle GPU work and level preparation, run `npm run build` and `npm run preview`,
then `node tools/bench/rest-bench.mjs` in another terminal. With the pointer still, the menu
and sleeping handkerchief should issue no render calls or GPU submissions over 120 animation
ticks. Simulated time should continue to advance on the handkerchief. Use the
[game probe](../tools/bench/game-probe.mjs) for active folds. See the
[performance review](performance.md) for measurements and limitations.

## Debug a fold

Open [debug mode](http://localhost:5173/?debug). Once the menu appears, run this in the browser
console to exercise the solver and scorer without changing a challenge best.

```js
const game = window.__foldslop;
await game.start('first-fold', 'practice');
await game.autoFold();
await game.submit();
```

Use `game.view()` for session state, `game.actionLog()` for accepted and rejected commands
(excluding moves), and `game.frameStats()` for frame times. See the [debug API](../src/app/debugApi.ts)
for additional probes.

## Try the folding assists

Open [assists mode](http://localhost:5173/?assists) to play with the folding assists and a panel
to tune them. Choose a preset (Gentle is the recommended one), then adjust the sliders. Your
choices are saved in the browser. Without `?assists` every assist is off. The assists move only
the hand, never the cloth, so folds made with them are scored the same way. See
[assists.ts](../src/domain/folding/assists.ts).

## Troubleshooting

- **WebGPU unavailable.** Check hardware acceleration, browser updates and GPU drivers.
  [Force the unsupported screen](http://localhost:5173/?forceNoWebGPU) to test the fallback.
- **Slow cloth.** Close competing GPU workloads or choose **Fast** in Settings and load the next
  garment. The solver limits work per frame, so cloth can slow down under load.
- **Device lost.** Reload after a driver reset. Saved bests and settings survive a reload if
  browser storage is available. The current fold is lost.
- **Missing progress.** Check the current origin. Development and preview use different ports.
  The [save store](../src/platform/saveStore.ts) reads `fold-slop/save` from `localStorage` and
  tries to back up unreadable data to `fold-slop/save.corrupt` before returning defaults.

## Audio and settings

[Web Audio](../src/platform/audio.ts) generates sound effects. The [menu player](../src/platform/menuMusic.ts)
streams the [local recording](../src/assets/forget-me-not.ogg). Click or press a key if the browser blocks autoplay.

The [settings menu](../src/ui/components/SettingsModal.tsx) saves master volume, mute, menu music volume,
hover and click sounds, and shortcut visibility. Set menu music to zero to disable just the track.

## Deploy

The [CI workflow](../.github/workflows/ci.yml) verifies pushes and pull requests. Successful
pushes to `main` publish `dist/` to GitHub Pages. [Vite](../vite.config.ts) uses relative asset
paths and [generates third-party notices](../tools/build/thirdPartyNotices.ts) during the build.

**`npm run ship` pushes to `origin/main`.** The [release script](../tools/ship.mjs) requires a
clean `main` that is up to date with the remote. It runs `verify` before pushing and follows the
deployment when the GitHub CLI is available. Use `npm run ship -- --no-watch` to skip watching.
