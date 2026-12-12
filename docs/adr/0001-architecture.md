# ADR 0001: Modular monolith with ports and adapters

Status: accepted · 2026-12-12

## Context

The game couples a GPU cloth solver, a 3D renderer, browser APIs and a React UI. Scoring must
be deterministic and testable without a GPU, and the solver library is young (0.x) and may be
swapped or upgraded.

## Decision

One deployable static app, split into layers with import rules enforced by ESLint
(`eslint.config.js`):

| Layer | Path | May depend on | Notes |
| --- | --- | --- | --- |
| Domain | `src/domain` | nothing outside itself (no browser globals, three, nedo, React) | Geometry generation, fold targets, fold planner, scoring, progression rules |
| Application | `src/application` | domain | `GameSession` state machine + **ports** (`ClothRuntime`, `SaveStore`, `Clock`, `AudioPort`) |
| Engine | `src/engine` | domain, application ports, three, nedo | `NedoClothRuntime` adapter, `Stage`, `InputController`, `GuideView` |
| Platform | `src/platform` | application ports | `localStorage` saves, Web Audio, clock, capability checks |
| Content | `src/content` | domain | Garment manifests (JSON) + level list, validated on load |
| App | `src/app` | everything | Composition root (`createGame`) and the `?debug` API |
| UI | `src/ui` | app, application (views), domain types | React + Mantine overlay; the canvas sits behind it |

- `GameSession` is the single owner of game state: `idle → loading → ready → playing → settling →
  scored` (+ `error`). Commands invalid for the phase are rejected and logged.
- High-frequency cloth state never enters React; the UI reads small immutable views through
  `useSyncExternalStore`.
- Async solver readbacks carry a `generation`; results from a reset or reloaded cloth are dropped.
- The engine is a lazily loaded chunk (`import('../app/createGame')`): the capability check and
  boot screen do not wait for three.js and the solver's inlined network weights (~4.5 MB gz).

## Consequences

- Domain and application are tested in Node with fakes (`GameSession.test.ts`, scoring and
  content tests); the GPU path is covered by `tests/e2e/*.gpu.spec.ts`.
- Swapping the solver means writing another `ClothRuntime`.
