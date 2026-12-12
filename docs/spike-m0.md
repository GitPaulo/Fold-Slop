# M0 feasibility study – NeDO towel on a table

These measurements from 2026-12-12 informed the [solver configuration](adr/0002-solver-configuration.md).
The [prototype](../spike.html) and its [implementation](../src/spike/spike.ts) run only on
the [development server](README.md#run-locally). The [spike benchmark](../tools/bench/spike-bench.mjs)
and [live benchmark](../tools/bench/live-bench.mjs) exercise the prototype.

## Pinned versions

| Package        | Version | Licence    | Notes                                                                          |
| -------------- | ------- | ---------- | ------------------------------------------------------------------------------ |
| `nedo-web-sim` | 0.6.0   | Apache-2.0 | Bundled weights `nedo-2026-12-05` (Apache-2.0, upstream NeDO commit `df8f894`) |
| `three`        | 0.187.0 | MIT        | Version the solver is tested against                                           |

The [release build](../tools/build/thirdPartyNotices.ts) includes the solver's `LICENSE` and
`NOTICE` in `dist/THIRD_PARTY_NOTICES.txt`. The package embeds weights as data URLs.

## Hardware

NVIDIA RTX 3070 (Ampere), driver 621.24, Windows 11, Google Chrome 158 (D3D12 backend), 165 Hz display.
`precision: 'auto'` selects the `shader-f16` path on this adapter.

**Caveat:** the later measurements were taken while other software held the GPU at ~70 % utilisation
(sampled with `nvidia-smi`). Absolute numbers below are pessimistic; relative comparisons were made
back to back under the same load and are reliable.

## What was demonstrated

- One towel (0.50 × 0.35 m, 682 sim vertices) on an analytic box table plus a floor plane.
- Mouse grab (force-capped patch spring) with wheel lift, release on pointerup/cancel/blur, reset.
- Current-position picking: a CPU proxy mesh fed every frame by `body.createReadbackStream()`;
  Three `Raycaster` against the proxy, nearest vertex of the hit face. Readback latency 1–2 frames.
- Shared GPU device: `createWorld({ device: getWebGPUDevice(renderer) })`, `createThreeSyncGroup`
  so physics, vertex copies and render use one submit per frame.
- Scripted half-folds driven through `window.__spike`: **10/10 folded** with the opposite edges
  aligned within 1–4 cm, **0 NaN**, **0 triangle self-intersections**
  (exact Möller test from `nedo-web-sim/testing`) with the chosen configuration.

## Findings

1. **`contact.refreshMode: 'dat-exact'` is ~4× the cost of `'substep'` on this platform.**
   Same scene, low background load: 4.6 ms vs 1.1 ms per substep; disabling self-contact entirely
   gives 0.7 ms. Cost is almost independent of vertex count (204 → 1,836 vertices: 4.1 → 4.6 ms),
   i.e. dispatch-bound, most likely the mid-substep indirect refresh on D3D12. At 240 substeps/s
   `dat-exact` saturates the GPU (sim falls to ~0.45× real time under load).
2. **`'substep'` refresh alone lets layers interpenetrate occasionally** (2–5 intersecting
   triangle pairs in 1 of 4–10 folds). Raising `queryRadius` to 0.016 m removed them in 10/10
   folds. The guide's advice applies: with a mesh edge of ~1.7 cm the larger query radius makes
   in-plane neighbours candidates, so `restExclusionRadius` (0.02 m > `queryRadius`) is needed to
   keep flat-state pair counts at zero.
3. **Folded cloth never reaches a strict max-speed threshold.** Flat cloth settles to < 0.1 mm/s,
   but a folded stack keeps 1–3 vertices buzzing at 0.05–0.15 m/s (contact barrier jitter, mm
   amplitude, not visible) while mean speed is 1–3 mm/s. Settle detection must use a speed
   percentile (p95) and mean, not the maximum. Raising contact stiffness makes it much worse
   (p95 0.4 m/s at 3000); `dampingRate 1.0` and `strainDamping 0.004` reduce the bulk.
4. **When the solver falls behind real time, grab targets effectively teleport.** With the
   default `overloadPolicy: 'drop'`, a cursor that moves 0.5 m in one wall-clock second can move
   it in 0.1 s of sim time, which is a high-speed drag and caused penetrations. The engine must
   move the grab target toward the cursor at a bounded speed measured in _sim_ time.
5. **One grab point drags the edge middle; corners lag and can flop back** (see screenshot in a
   local run, `perf-results/spike.png`). This is acceptable as a skill element; it is the reason
   the second anchor (pin) control exists.
6. `cpu-ref` backend runs in Node (~60 ms per substep for 81 vertices): usable for tiny
   integration tests of the runtime adapter, not for content checks.

## Decision

Proceed with NeDO. The initial configuration used these solver options.

```ts
createWorld({
  fixedDt: 1 / 240,
  maxSubsteps: 4,
  solverIterations: 5,
  precision: 'auto',
  contact: { refreshMode: 'substep', queryRadius: 0.016, restExclusionRadius: 0.02 },
});
```

The cotton preset used `dampingRate` of 1.0 and `strainDamping` of 0.004. The grab used about
220 N/m stiffness, 1.2 N maximum force, 0.6 damping and a 2.5 cm radius. Target speed was
limited in simulation time.

The study recommended keeping `dat-exact` available for strong GPUs and repeating the
benchmarks on an idle GPU and a second desktop GPU before release.
