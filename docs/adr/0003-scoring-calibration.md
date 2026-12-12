# ADR 0003 – Scoring semantics and calibration on simulated cloth

Accepted on 2026-12-12 for ruleset version 1.

## Decision

The [evaluator](../../src/domain/scoring/evaluate.ts) rejects invalid snapshots before scoring.
For valid snapshots it compares every symmetric variant of each permitted profile. The variant
with the most completed steps wins. Quality breaks ties, followed by uncapped quality.

- **Alignment** fits yaw and translation using closed-form 2D Procrustes alignment with fixed scale.
- **Fold steps** use pairs of vertices that should stack. A pair is in place if both vertices
  are near their targets and horizontally close.
  - An in-place pair is **inverted** if the expected upper vertex sits more than 0.5 mm
    below the lower one. Touching layers at the crease count as stacked.
  - A step is **reversed** when at least 30% of its pairs are inverted.
  - Otherwise it is **incomplete** when fewer than 50% are in place with the correct layer order.
  - Either outcome caps quality at 59, below bronze.
- **Neatness** compares the 98th-percentile height with the thickest local stack and
  rewards flatness away from creases. Global layer indices track ordering. Their range
  can double with every fold. A shop-folded polo reaches index 15 while being four to six
  sheets thick.

The [ruleset](../../src/domain/scoring/types.ts) weights edge alignment at 35%, fold order at
25%, footprint at 20%, neatness at 15% and placement at 5%. Bronze starts at 60, silver at 75,
gold at 90 and perfect at 98. Points equal `round(basePoints * quality / 100)` with base points
of 100 for tutorial garments, 150 for everyday and 200 for advanced.

## Why the thresholds changed

The original rules required 75% of pairs to pass and treated touching layers as reversed.
These rules came from idealised fixtures and failed on two real folds.

- A good half fold with a rolled corner scored 59. It had just one inverted pair and 22
  touching pairs.
- A towel whose second fold landed a few centimetres short also scored 59. The shortfall
  should reduce alignment points while still counting as a completed fold.

After recalibration, the same captured states score 86 / 93 / 96 (handkerchief) and
85 / 92 / 73 (towel). Inside-out folds are still caught, now through inverted pairs.

## Regression fixtures

[Recorded folds](../../tests/fixtures/sim/) contain positions captured from the GPU solver.
The [regression tests](../../src/content/simFixtures.test.ts) check each quality band and
derive negative cases by reversing layers, adding motion and moving cloth off the table.
Follow the [fixture capture guide](../garments.md#test-on-a-gpu) to add a case.
