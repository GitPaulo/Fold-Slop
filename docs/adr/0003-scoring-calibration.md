# ADR 0003 – Scoring semantics and calibration on simulated cloth

Accepted on 2026-12-12 for ruleset version 1.

## Decision

The [evaluator](../../src/domain/scoring/evaluate.ts) rejects invalid snapshots before scoring.
For valid snapshots it compares every symmetric variant of each permitted profile. The variant
with the most completed steps wins. Quality breaks ties, followed by uncapped quality.

- **Alignment** fits yaw and translation using 2D Procrustes alignment with fixed scale,
  reweighted (Huber) so that a badly placed flap does not drag the frame for the rest.
- **Fold steps** use pairs of vertices that should stack. Each pair earns credit for how
  closely the flap sits on its base: the worse of the flap-to-base offset (compared with the
  target's) and how far either vertex lies from its target. The reach scales with the step's
  flap: 35% of its depth, clamped to 3–8 cm, plus 1.2 cm slack. Credit is full within half the
  reach and fades to zero at the reach, so a fold that comes up about a third short still counts.
  - An in-place pair is **inverted** if the expected upper vertex sits more than 0.5 mm
    below the lower one. Touching layers at the crease count as stacked.
  - A step is **reversed** when inverted pairs carry at least 30% of the step's weight.
  - Otherwise it is **incomplete** when its mean credit is below 50%.
  - Either outcome caps quality at 59, below bronze.
- **Step order.** Orders of the authored steps that give exactly the same folded shape (folds
  that do not overlap, or that cross at right angles) are compiled as extra variants. Folding
  in such an order is a real fold: it keeps 80% of its fold-order credit and gets a tip naming
  the order the level asks for, instead of reading as "went underneath".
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
