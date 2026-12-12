# ADR 0001 – Modular monolith with ports and adapters

Accepted on 2026-12-12.

## Context

Fold Slop ships as one static app. The cloth simulation needs a GPU, but scoring must be
deterministic and testable in Node. The solver is still at version 0.x and may change.

## Decision

Keep game rules independent of rendering, browser APIs and the solver.
[ESLint](../../eslint.config.js) enforces import restrictions in the domain and application layers.

| Layer                                 | Responsibility                                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [Domain](../../src/domain/)           | Geometry, fold targets, planning, scoring and progression. Pure functions over data.                                     |
| [Content](../../src/content/)         | Validate garment manifests and levels. Build and cache level bundles on demand.                                          |
| [Application](../../src/application/) | Own session state and define [ports](../../src/application/ports.ts) for cloth, saves, time and audio.                   |
| [Engine](../../src/engine/)           | Run [NeDO](https://github.com/scottstts/NeDO-Web-Sim) on the three.js renderer's WebGPU device. Handle input and guides. |
| [Platform](../../src/platform/)       | Implement browser storage, audio, the clock and WebGPU checks.                                                           |
| [App](../../src/app/)                 | Wire the adapters into the session and expose the optional debug API.                                                    |
| [UI](../../src/ui/)                   | Render the React and Mantine overlay above the canvas.                                                                   |

## How a fold reaches the results screen

1. [App](../../src/ui/App.tsx) checks WebGPU availability. [GameShell](../../src/ui/GameShell.tsx)
   then loads [createGame](../../src/app/createGame.ts) lazily so the boot screen can appear
   before three.js and the solver weights arrive. The shell owns the [device lifecycle](0004-gpu-lifecycle.md).
2. [GameSession](../../src/application/GameSession.ts) starts in `idle`. Starting a level moves it
   through `loading` to `ready` once the runtime has loaded the garment. The first grab starts
   the clock and enters `playing`.
3. [InputController](../../src/engine/InputController.ts) dispatches commands to the session.
   The session checks the phase and forwards accepted cloth operations through `ClothRuntime`.
   [React subscribes](../../src/ui/GameContext.ts) to small session and hand views. Per-frame
   vertex positions stay in the engine.
4. Submitting releases the handles and enters `settling`. The session checks [motion](0002-solver-configuration.md)
   before reading a snapshot. It discards stale results when the attempt or cloth generation changes.
5. The [evaluator](../../src/domain/scoring/evaluate.ts) compares the snapshot with the permitted
   targets. The session enters `scored` and publishes the [score breakdown](0003-scoring-calibration.md).
   A failed load or scoring exception enters `error`.

Only valid challenge results can update a personal best. Higher quality wins and a faster time
breaks ties. [Progression](../../src/domain/progression/levels.ts) requires at least bronze on
each prerequisite. Practice allows locked levels and undo.

## Consequences

A replacement solver implements `ClothRuntime`. [Session tests](../../src/application/GameSession.test.ts)
use fakes, while [GPU tests](../../tests/e2e/) exercise the real adapters. See the
[development guide](../README.md#check-a-change) for the commands.
