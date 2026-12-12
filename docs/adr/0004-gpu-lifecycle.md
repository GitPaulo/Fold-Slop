# ADR 0004 – One GPU device per page, created after mount settles

Accepted on 2026-12-12.

## Context

React StrictMode mounts, unmounts and re-mounts effects in development. The game shell created
the game in an effect, so two `WebGPURenderer`s and two devices were initialised at once. The
first was disposed when it resolved, but it had already installed `window.__foldslop`. Whichever
instance won the race determined whether the debug API pointed at a destroyed device. The
symptoms were a frozen frame loop (one frame in three seconds), "device lost" on the next
readback, and extra stalls in the frame-time tails.

## Decision

- [GameShell](../../src/ui/GameShell.tsx) defers `createGame` with `setTimeout(0)` and clears the
  timer in cleanup, so the StrictMode probe mount never creates a device.
- The debug API is installed by the shell for the kept instance only, and uninstalls itself on
  dispose.
- [Stage](../../src/engine/Stage.ts) clamps negative first-frame deltas because animation frame
  timestamps can predate `performance.now()`.

## Consequences

One device per page in development and production. After the fix, the probe's frame times are
a steady 6.1 ms (165 Hz) when the GPU is otherwise idle.
