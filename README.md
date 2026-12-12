# Fold Slop

A calm, tactile browser game about folding clothes. Grab, lift and fold garments on a table;
the fabric is simulated in real time on your GPU with [NeDO](https://github.com/scottstts/NeDO-Web-Sim)
(`nedo-web-sim`) and rendered with three.js `WebGPURenderer`.

**Requirements to play:** a desktop browser with WebGPU (Chrome or Edge 113+) and hardware
acceleration enabled. Without WebGPU the game explains why it cannot run.

## Develop

```powershell
npm ci
npm run dev          # http://localhost:5173  (add ?debug for the scripting API)
```

| Command | What it does |
| --- | --- |
| `npm run verify` | Everything CI runs: lint, format check, typecheck, unit tests, build, smoke e2e |
| `npm test` | Unit tests (domain, scoring, content, session, saves; Node, no GPU) |
| `npm run test:e2e` | Smoke e2e on the production build (bundled Chromium, no GPU needed) |
| `npm run test:gpu` | Real-GPU e2e in installed Chrome: scripted folds, stability, scoring, frame pacing |
| `npm run build` / `npm run preview` | Static production build in `dist/` / serve it on :4173 |
| `npm run ship` | From a clean, up-to-date `main`: verify, push, and watch the Pages deploy |

Deploys go to GitHub Pages from `main` via `.github/workflows/ci.yml`. The build uses a
relative base, so it works under any sub-path.

## How it is put together

See `docs/adr/`. In short: a modular monolith.
- Pure **domain** code covers garment geometry, fold targets, the fold planner and scoring.
- A **GameSession** state machine talks to the solver through a `ClothRuntime` port.
- The **engine** adapters handle the solver, renderer and input.
- A React + Mantine **UI** overlays the canvas.

Scoring is deterministic and calibrated against real solver output (`tests/fixtures/sim`).

## Adding a garment

1. Author a flat pattern in `src/content/garments/<id>.json` (`GarmentManifest`,
   `src/domain/garment/schema.ts`).
   - **Coordinates:** metres, x right, z toward the player, neck at negative z.
   - **Pattern:** an outline with named landmarks, a fabric preset and a mesh `resolution`.
   - **Fold profiles:** each step is a line a→b. The cloth on the side where
     `(b−a)×(p−a) > 0` folds over the line. Lines are in the coordinates left by the previous
     steps.
   - **Look:** decor strokes, colourways and provenance.
2. Add a level in `src/content/levels.ts`. Its `requires` entries must name earlier levels.
3. Run `npm test`. The content gate checks:
   - the mesh is valid (manifold, angles, no near-touching rest vertices, 150–3500 vertices);
   - every fold step stacks cloth;
   - targets are at most 6 sheets thick;
   - every symmetric variant scores ≥ 98 against itself;
   - unfolded, inside-out and partial folds stay below bronze.

   Then accept the new geometry fingerprint snapshot.
4. Try it on the GPU: `node tools/bench/game-probe.mjs <level> 5` (dev server running,
   `MODE=practice` for locked levels). Add `SNAP_DIR=tests/fixtures/sim` to capture scoring
   fixtures.

## Troubleshooting

- **"This browser can't run the cloth simulation"**: WebGPU is unavailable. Update Chrome or
  Edge, enable hardware acceleration, and update GPU drivers.
- **Cloth moves in slow motion / "graphics card is busy" notice**: another app or game is using
  the GPU, or the frame rate is under 60. The simulation deliberately slows down rather than
  overloading the GPU. Scoring waits for the cloth, so results are unaffected.
- **"Something went wrong" after a driver reset**: the GPU device was lost. Reload the page;
  your progress is saved locally.
- **Saves**: stored in `localStorage` (`fold-slop/save`), versioned. Unreadable data is backed
  up to `fold-slop/save.corrupt` and the game starts fresh.
