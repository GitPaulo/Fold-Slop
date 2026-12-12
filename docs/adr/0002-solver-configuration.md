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

Hands and pins grab a patch of cloth with a force limit. Targets move at up to 1.1 m/s
in simulation time. Within 3.5 cm of the table the limit falls to 0.45 m/s.

A grab on the garment's edge also holds the other layers lying there (up to 4 layers, within the
grab radius and 3 cm in height), each at its own offset from the hand. A grab one row inside the
edge holds only the layer touched. See [pinch.ts](../../src/domain/folding/pinch.ts).

## Why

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
  where their edges line up, hence the edge rule. Pinched layers are held at the hand's height,
  not at a fixed vertical offset: a fold turns the stack over, and a fixed offset dragged the top
  layer through the others. Scripted corrections hold one row inside the edge, so they move only
  the layer they straighten.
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
