# Performance review, 13 December 2026

Compared production builds of `ad79b45` and the working tree on an RTX 3070 in
headless Chrome at 1600 × 900. Playwright served the built assets directly because
the test environment blocked localhost connections. The [solver settings](adr/0002-solver-configuration.md),
garment meshes, scoring rules, shadow resolution and pixel ratio are unchanged.

## Idle work

The [stage](../src/engine/Stage.ts) used to redraw the table, shadows and cloth on
every animation tick. The [cloth adapter](../src/engine/NedoClothRuntime.ts) also
copied the sleeping mesh to Three and back to the CPU for picking.

The stage now redraws on motion, input, camera changes, resize and session changes.
The solver still advances on every running tick. Once the single body sleeps, the
[position stream](../src/engine/PositionReadback.ts) drains any older copy and
captures the final pose before skipping further mesh transfers. Wake-up resumes
the usual sync path. Reset and undo start a fresh stream so an older copy cannot
overwrite the restored picking mesh.

For future scene changes, call `stage.requestRender()` when changing something
visible while the cloth might be asleep. The single-body assumption matters if
more simulated objects are added.

The [idle benchmark](../tools/bench/rest-bench.mjs) counts calls to the game's
WebGPU queue over 120 animation ticks. On the final run the menu went from 360
submissions to zero. The handkerchief asleep under a stationary pointer went from
600 to zero while advancing about 0.73 simulated seconds. With another GPU workload
the original sleeping count was 510, and the revised count was still zero.

## CPU work

| Workload | Before | After | Equivalence check |
| --- | ---: | ---: | --- |
| Prepare all 13 level bundles | 122.0 ms | 74.1 ms | Identical serialised fold targets, including partials |
| Aim an assisted grab on the flat hoodie | 2.25 ms | 0.40 ms | All 79 step masks and 316 sampled grab aims matched |
| Generate six 256 × 256 weave normal maps | 93.5 ms | 27.2 ms | Every RGBA byte matched, including extra 1 × 1 and 11 × 11 cases |

These are separate workloads. A level normally builds one bundle and one normal
map. The [benchmark](../tools/bench/rest-bench.mjs) reports the median of seven
fresh catalogue passes in Chrome. The other measurements used Node 22, alternating
the original and revised implementations. Grab timing used 13 batches of 35 calls.
Texture timing used 11 batches with an in-memory pixel buffer, excluding GPU upload.

The [vertex grid](../src/domain/garment/vertexGrid.ts) uses numeric coordinates and
preserves neighbour traversal and tie order. [Grab aiming](../src/domain/folding/assists.ts)
reads the existing partial targets before building exposure masks for the chosen step.
The [weave generator](../src/engine/textures.ts) evaluates each height once and
keeps double precision until the final pixel conversion.

## Gameplay checks

The [frame pacing test](../tests/e2e/fold.gpu.spec.ts) reported 6.1 ms median
and 6.2 ms p99 on both builds over the last 600 ticks. The p95 changed from
6.1 to 6.2 ms. This run showed no active folding speedup.

The production build, lint, formatting, types, 249 unit tests and three smoke
tests passed. The revised build passed 16 of 19 GPU tests, including all 12
[UI checks](../tests/e2e/ui.gpu.spec.ts). The new check confirms that a sleeping
cloth stops drawing, its CPU copy matches the GPU snapshot exactly, time advances,
and hover and grab trigger rendering again.

All three GPU failures also occurred when running the same tests against the
original production build.

- Both builds scored 59 against a minimum of 60 on the hand-towel recovery folds
  after hostile input and lost focus. The [input test](../tests/e2e/abuse.gpu.spec.ts)
  now sets the browser property the game observes (`document.hidden`) and resumes
  after the automatic pause. Both builds released the hand.
- Both builds had intersections outside the crease in 2 of 10 first-level folds.
  All 20 attempts were valid, with no NaNs. The original scores ranged from
  77 to 97, the revised scores from 79 to 96.

These samples cannot establish identical outcomes for every fold. Even two
fixed-step replays of the original Balanced build diverged after self-contact.
The largest absolute coordinate difference after release was 20.6 mm between
those two runs and 13.0 and 19.7 mm comparing each to a revised run. No solver
or scoring thresholds were adjusted to make the checks pass.

A separate replay across Fast, Balanced and Precise used the same 60 Hz inputs
in each build. Simulated time and the sampled positions matched exactly at rest,
halfway through the carry, after undo and after reset. After release the maximum
coordinate differences were 21.4, 20.4 and 35.0 mm respectively. These are
single-run differences, not estimates of typical error.
