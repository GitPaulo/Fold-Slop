# ADR 0002 – Solver configuration and hand control

Accepted on 2026-12-12 based on the [feasibility study](../spike-m0.md) and
[game probe](../../tools/bench/game-probe.mjs).

## Decision

The [cloth runtime](../../src/engine/NedoClothRuntime.ts) configures the solver when loading a garment.

| Preset   | Time step | Max substeps | Iterations | Contact refresh |
| -------- | --------- | ------------ | ---------- | --------------- |
| Fast     | 1/180 s   | 3            | 4          | `substep`       |
| Balanced | 1/240 s   | 4            | 5          | `substep`       |
| Precise  | 1/240 s   | 4            | 5          | `dat-exact`     |

All presets use automatic precision (f16 where supported), a 16 mm query radius,
a 20 mm rest exclusion radius and the default 2 mm barrier radius.

The hand grabs a patch of cloth with a force limit. Pins are hard solver pins on the touched
vertex (and on the layers stacked under it at an edge), fixed exactly where the cloth lies: placing
one moves nothing, and pulling stretches the cloth around it rather than dragging it along. They
used to be stiff, force-capped grabs. Those pulled the cloth to the click point and up off the
table when placed, and slid once a pull passed 2.5 N. Hand targets move at up to 1.1 m/s
in simulation time. Within 3.5 cm of the table the limit falls to 0.45 m/s. The world runs with
`kinematicInterpolation`, so each frame's target motion is spread evenly over its substeps.

The hand never carries cloth lower than 4 mm above the cloth already lying under it (and 2.5 cm
ahead of it). Cloth the hand holds, or that hangs from it, doesn't count: that's anything within
1.5 × the grab radius + 1.5 × the hand's height of the grip, measured in the flat pattern.

A grab on the garment's edge also holds the other layers lying there (up to 4 layers, within the
grab radius and 3 cm in height). Each layer is held at fixed coordinates in the grabbed patch's
own frame (two tangents and the material normal, refitted every frame), spread at least 3 mm (or
the fabric's thickness) apart along the normal in their stack order. A grab one row inside the
edge holds only the layer touched. See [pinch.ts](../../src/domain/folding/pinch.ts).

The solver's sheet (edges of 1.8–2.5 cm) is not what's drawn. The
[render surface](../../src/domain/garment/subdivision.ts) is two rounds of Loop subdivision
pushed to the limit surface, 16 triangles per solver triangle. Outline corners are held and hems
stay straight. Each render vertex, and its normal, is a fixed stencil of about 10 solver
vertices, applied in the vertex shader to the live positions
([SmoothClothSurface](../../src/engine/SmoothClothSurface.ts)). Picking, pinching and scoring
still use the solver's own vertices.

## Why

- Drawn at solver resolution, a crease or a lifted hem showed its facets. Refining the solver
  mesh instead would cost contact work at every substep: halving the edge length quadruples the
  vertices. The render surface costs one 10 KB GPU copy per frame and a short loop per vertex.

- `'dat-exact'` is what the library recommends for multi-layer cloth, but it costs about 4× per
  substep here. On the reference RTX 3070 with other GPU load it took the median frame from
  6 ms to 24–42 ms, with multi-second stalls, and the lagging solver ruined folds (3/5 towel
  folds failed). It remains an opt-in quality setting.
- A thicker cloth barrier (3 mm) did not remove intersections and made folds worse, so the
  default stays.
- Dragging a corner low and sideways across the stack caused self-intersections. We reduced
  hand speed near the table and changed scripted corrections to lift, carry and lower only
  exposed cloth. The share of two-step towel folds ending with intersections fell from about
  half of runs to one in eight.
- The library's patch grab picks its vertices by distance in the flat pattern, so it only ever
  held the touched layer. Folding a folded stack then dragged the lower layers by friction alone
  and they sheared apart, undoing earlier folds. A real hand can get under every layer only
  where their edges line up, hence the edge rule. Scripted corrections hold one row inside the
  edge, so they move only the layer they straighten.
- Pinched layers used to be held at the hand's height. A stacked edge has every layer at the
  same spot, so all their grabs pulled toward one point and pressed the layers through the 2 mm
  barrier. A fixed vertical offset is no better: a fold turns the stack over, and the offset
  dragged the top layer through the others. Holding each layer in the grabbed patch's frame
  keeps it apart, and it turns over with the fold. The layer that lay under the grabbed one ends
  up on top of it, as it would in a real hand.
- `'substep'` contact runs without DAT's displacement budget, so the barrier is all that keeps
  layers apart, and a vertex moving more than about 2 mm in one substep can pass through. Two
  things exceeded that. Without `kinematicInterpolation` a grab target jumped a whole frame's
  travel (up to 18 mm) on the first substep. And a hand carried low over a stack pulled its cloth
  down into the stack. The hand floor stops the second. Cloth hanging from a higher hand is
  ignored because the position readback lags a few frames: stale hanging cloth would read as a
  floor above the hand and hold it up.
- Speed limits are in simulated time because when the solver falls behind real time (heavy GPU
  load), wall-clock targets teleport and tear through contact.

## Simulation time and settling

All three presets advance at most 16.7 ms per frame. Below 60 FPS the cloth moves in slow
motion. Scripted play and settling use `ClothRuntime.simTime` so a slow frame alone cannot
make a fold time out.

[GameSession](../../src/application/GameSession.ts) waits for 0.5 seconds of quiet motion or
8 seconds of simulated time, with a 40-second wall-clock limit if the solver stalls. The
player's attempt timer uses elapsed wall time and excludes pauses. The
[speed monitor](../../src/app/createGame.ts) warns the player after three consecutive
one-second samples below 60% of real time.

## Known limits

- Under full GPU contention (another game at 98% utilisation) the simulation runs in slow
  motion. There is no NaN and no crash, but scripted folds and settle can time out
  (`unsettled`).
- `restExclusionRadius 0.02` disables contact between vertices that start within 2 cm, which
  avoids rest-state jitter. The cost is that at a tight 180° crease a few neighbouring triangles
  can interpenetrate. Measured over 10 handkerchief folds: 0–3 such pairs, all inside the
  crease band, and **0 anywhere else**. The GPU e2e therefore requires zero intersections
  outside the crease and at most 12 inside it.
- One to three vertices can keep moving after a fold, so settle detection uses the 95th
  percentile and mean speed.
