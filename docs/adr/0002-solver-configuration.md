# ADR 0002: Solver configuration and hand control

Status: accepted · 2026-12-12 · Evidence: `docs/spike-m0.md`, `tools/bench/game-probe.mjs`

## Decision

`createWorld` with `fixedDt 1/240`, `maxSubsteps 4`, 5 solver iterations, `precision 'auto'`
(f16 where supported), and contact `refreshMode 'substep'`, `queryRadius 0.016`,
`restExclusionRadius 0.02`, default barrier radius (2 mm). The "Fast" setting uses 1/180 s,
3 substeps and 4 iterations; "Precise" uses `'dat-exact'`.

Hands and pins are force-capped patch grabs. Their targets move toward the requested point at a
bounded speed **in simulated time**: 1.1 m/s, or 0.45 m/s when within 3.5 cm of the table.

## Why

- `'dat-exact'` is what the library recommends for multi-layer cloth, but it costs about 4× per
  substep here. On the reference RTX 3070 with other GPU load it took the median frame from
  6 ms to 24–42 ms, with multi-second stalls, and the lagging solver ruined folds (3/5 towel
  folds failed). It remains an opt-in quality setting.
- A thicker cloth barrier (3 mm) did not remove intersections and made folds worse, so the
  default stays.
- Self-intersections in towel folds were traced, move by move, to *dragging a corner low and
  sideways across the stack*, never to the main lift-and-carry. Two fixes followed:
  - the slower near-table hand speed, which protects players too;
  - the scripted tidy moves now lift, carry and lower, and only grab what is exposed on top.

  Together these took two-step towel folds from about 50% of runs ending with intersections to
  1 in 8.
- Speed limits are in simulated time because when the solver falls behind real time (heavy GPU
  load), wall-clock targets teleport and tear through contact.

## Simulated time is the gameplay clock

With `maxSubsteps 4` at 240 Hz the solver advances at most 16.7 ms per frame. Below 60 FPS, or
when other software saturates the GPU, the cloth therefore runs in **slow motion** rather than
spending ever more GPU time to catch up. Anything that depends on cloth motion is measured in
simulated time (`ClothRuntime.simTime`):

- Settling: quiet for 0.5 s simulated, or give up after 8 s simulated. A 40 s wall-clock cap
  applies if the solver stalls.
- Scripted play pacing.

Otherwise a player on a busy GPU would have their fold thrown out as "unsettled". When the
solver keeps under 60% of real time for 3 s while folding, the player gets a one-time notice
(`SLOW_GPU_NOTICE`).

## Known limits

- Under full GPU contention (another game at 98% utilisation) the simulation runs in slow
  motion. There is no NaN and no crash, but scripted folds and settle can time out
  (`unsettled`).
- `restExclusionRadius 0.02` disables contact between vertices that start within 2 cm, which
  avoids rest-state jitter. The cost is that at a tight 180° crease a few neighbouring triangles
  can interpenetrate. Measured over 10 handkerchief folds: 0–3 such pairs, all inside the
  crease band, and **0 anywhere else**. The GPU e2e therefore requires zero intersections
  outside the crease and at most 12 inside it.
- Folded cloth never fully stops; 1–3 vertices keep buzzing, so settle detection uses p95 and
  mean speed.
