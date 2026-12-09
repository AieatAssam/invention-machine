import type { LabServices } from './LabServices';

export type ServicesState =
  | { state: 'loading' }
  | { state: 'ready'; services: LabServices }
  | { state: 'unavailable'; reason: string };

/** True when the dev-only mock was requested with `?mock` (never true in production builds). */
export function mockRequested(): boolean {
  return import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('mock');
}

/**
 * Resolve the services implementation:
 *  1. DEV + `?mock` → mockServices (dead-code eliminated from production builds).
 *  2. `./realServices.ts` if it exists (written at integration), exporting `createLabServices()`.
 *  3. Otherwise: unavailable.
 */
export async function resolveServices(): Promise<ServicesState> {
  if (import.meta.env.DEV && mockRequested()) {
    const m = await import('./mockServices');
    return { state: 'ready', services: m.createMockServices() };
  }
  const real = import.meta.glob<{ createLabServices: () => Promise<LabServices> }>('./realServices.ts');
  const loader = real['./realServices.ts'];
  if (!loader) {
    return { state: 'unavailable', reason: 'The simulation engine is not part of this build yet.' };
  }
  try {
    const mod = await loader();
    return { state: 'ready', services: await mod.createLabServices() };
  } catch (err) {
    return { state: 'unavailable', reason: err instanceof Error ? err.message : String(err) };
  }
}
