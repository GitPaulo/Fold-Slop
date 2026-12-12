# Garments and levels

A garment defines a flat pattern and the ways it can fold. A level chooses which of those folds
count, where the garment starts and how the player unlocks it. For example, `first-fold` and
`pocket-square` use the same [handkerchief](../src/content/garments/handkerchief.json) with
different fold profiles.

## Define the pattern

Create `src/content/garments/<id>.json` using the [manifest schema](../src/domain/garment/schema.ts).
The [catalogue](../src/content/catalog.ts) discovers JSON files automatically.

- Draw the outline in metres as `[x, z]`. Positive x points right and positive z points towards the
  player. Place the neck at negative z and give landmarks unique names.
- Choose a [fabric preset](../src/domain/garment/fabrics.ts), grab radius and resolution.
  Resolution is the target mesh edge length. Smaller values produce a denser mesh.
- Define colour variants, decorative strokes and provenance. Decoration has no effect on physics.
- Give each fold profile a unique ID and one to six steps. Specify the symmetries that should
  produce equally valid solutions.

## Choose the moving side

Each step folds across the directed line from `a` to `b`. Write each line in the coordinates
left by the previous step. This step from the handkerchief folds the right half onto the left.

```json
{
  "label": "Fold in half",
  "hint": "Lift one edge and lay it exactly on the opposite edge",
  "a": [0, 0.2],
  "b": [0, -0.2]
}
```

For a point `[x, z]`, the [fold compiler](../src/domain/folding/folds.ts) moves it when
`(bx - ax) * (z - az) - (bz - az) * (x - ax) > 0`. Swap the endpoints to move the opposite side.

## Register and test the level

Add an entry to [levels.ts](../src/content/levels.ts) following [LevelDef](../src/domain/progression/levels.ts).
Reference the garment ID, profile IDs and optional colour ID. Each prerequisite in `requires`
must appear earlier in the list. Include every new profile in at least one level.

Run `npm test`. Check failures before updating snapshots.

- [Geometry validation](../src/domain/garment/validate.ts) checks mesh topology, triangle angles,
  vertex separation and the budget of 150 to 3,500 vertices.
- [Content tests](../src/content/content.test.ts) require every step to stack cloth, a final stack
  of two to six sheets and a self-score of at least 98 for every variant. Unfolded, inside-out
  and partial folds must score below bronze.
- [Playability tests](../src/content/playability.test.ts) check spawn clearance and the scripted
  planner for every level.

When changing an existing garment's geometry, increment its `version`. To accept an intentional
fingerprint change, update the content snapshot and review the diff.

```sh
npm test -- src/content/content.test.ts -u
git diff -- src/content/__snapshots__/content.test.ts.snap
npm test
```

## Test on a GPU

Start [the dev server](README.md#run-locally). In a second terminal, run the
[game probe](../tools/bench/game-probe.mjs) with a **level ID** and run count. It uses installed
Chrome. Practice mode bypasses challenge locks.

```powershell
$env:MODE = 'practice'
$env:SNAP_DIR = 'perf-results/snapshots'
node tools/bench/game-probe.mjs hand-towel 5
Remove-Item Env:MODE, Env:SNAP_DIR
```

Inspect the scores, intersections and frame times alongside `perf-results/probe-hand-towel-*.png`.
Omit `SNAP_DIR` for a run without JSON captures. The probe reuses filenames on each run.

To keep a regression case, copy a reviewed snapshot into [tests/fixtures/sim](../tests/fixtures/sim/)
under a unique name. Add its filename stem and expected quality range to
[simFixtures.test.ts](../src/content/simFixtures.test.ts), then run `npm test`. Use the
[scoring calibration notes](adr/0003-scoring-calibration.md) to judge what the fold deserves.
