# ADR 0003: Scoring semantics and calibration on simulated cloth

Status: accepted · 2026-12-12 · Ruleset version 1

## Decision

- **Alignment** fits only yaw and translation (closed-form 2D Procrustes), never scale, against
  every symmetric variant of every permitted profile; the best variant scores.
- **Fold steps** are judged on stacking pairs: a moved vertex over its nearest stationary
  vertex. A pair is *in place* if both vertices are near their targets and horizontally close.
  - It is **inverted** if the "upper" vertex is clearly below (dy < −0.5 mm). Touching pairs
    (|dy| ≤ 0.5 mm, common at the crease) count as stacked.
  - A step is **reversed** (wrong layer order) when ≥ 30% of its pairs are inverted.
  - Otherwise it is **incomplete** (missing fold) when fewer than 50% are in place.
  - Either outcome caps quality at 59, below bronze.
- **Neatness height** compares the 98th-percentile height with the target's real **stack
  depth**: the thickest local stack, from compacted local layer ranks. Global layer indices
  double with every fold (a shop-folded polo reaches index 15 while being 4–6 sheets thick);
  they are kept only for ordering.

## Why the thresholds changed

The first thresholds (stepPass 0.75, "reversed" = in place but not clearly above) came from
idealised fixtures. On real solver output:

- A good half fold with a rolled corner was labelled "reversed" and scored 59. It had **1**
  inverted pair; its misses were a rolled-under corner and 22 pairs lying touching.
- A towel whose second fold landed a few centimetres short was capped at 59. Being sloppy should
  cost alignment points, not count as a missing fold.

After recalibration, the same captured states score 86 / 93 / 96 (handkerchief) and
85 / 92 / 73 (towel). Inside-out folds are still caught, now through inverted pairs.

## Regression fixtures

`tests/fixtures/sim/*.json` are positions captured from the GPU solver after scripted folds.
`src/content/simFixtures.test.ts` pins each to a quality band. It also derives negative cases
from real data: the same folds turned inside out, still moving, and half off the table.

To add one, run:

```
SNAP_DIR=tests/fixtures/sim node tools/bench/game-probe.mjs <level> <runs>
```

Then inspect the screenshots and add a band.
