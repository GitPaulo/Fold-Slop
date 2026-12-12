import type { Clock } from '../application/ports';

export const browserClock: Clock = {
  now: () => performance.now() + performance.timeOrigin,
  delay: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export type Capability =
  | { readonly ok: true; readonly adapter: string; readonly shaderF16: boolean }
  | {
      readonly ok: false;
      readonly reason: 'no-webgpu' | 'no-adapter' | 'error';
      readonly detail: string;
    };

/**
 * WebGPU availability check. The cloth solver needs WebGPU compute; there is no WebGL fallback
 * for simulation, so unsupported browsers get an explanatory screen instead of the game.
 */
export async function checkWebGPU(): Promise<Capability> {
  if (new URLSearchParams(location.search).has('forceNoWebGPU'))
    return { ok: false, reason: 'no-webgpu', detail: 'Disabled by ?forceNoWebGPU' };
  if (!('gpu' in navigator) || !navigator.gpu)
    return {
      ok: false,
      reason: 'no-webgpu',
      detail: 'navigator.gpu is not available in this browser.',
    };
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter)
      return { ok: false, reason: 'no-adapter', detail: 'No compatible GPU adapter was found.' };
    const info = adapter.info;
    return {
      ok: true,
      adapter:
        [info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'unknown',
      shaderF16: adapter.features.has('shader-f16'),
    };
  } catch (e) {
    return { ok: false, reason: 'error', detail: e instanceof Error ? e.message : String(e) };
  }
}

export function prefersReducedMotion(): boolean {
  return (
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
