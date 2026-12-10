/// <reference lib="webworker" />
/**
 * The single simulation worker script (ES module worker). One bundle serves both
 * roles so the physics engine (Rapier + inlined WASM, ~3.5 MB) ships once:
 *   name 'im-live' → live simulation host (liveHost.ts)
 *   otherwise      → evaluation host (evalHost.ts)
 * Physics / challenge modules are loaded lazily; WASM is initialised once per worker.
 */
import { createEvalWorkerHost } from './evalHost';
import { createLiveWorkerHost } from './liveHost';
import { wrapScope } from './protocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const loadDeps = () => import('./deps.real').then((m) => m.realEvalDeps);
if (scope.name === 'im-live') createLiveWorkerHost(wrapScope(scope), loadDeps);
else createEvalWorkerHost(wrapScope(scope), loadDeps);
