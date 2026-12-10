/// <reference lib="webworker" />
/**
 * The single simulation worker script (ES module worker). One bundle serves both
 * roles so the physics code ships once (its WASM is a separate, shared .wasm asset):
 *   name 'im-live' → live simulation host (liveHost.ts)
 *   otherwise      → evaluation host (evalHost.ts)
 * Physics / challenge modules are loaded lazily; WASM is initialised once per worker.
 */
import { createEvalWorkerHost } from './evalHost';
import { createLiveWorkerHost } from './liveHost';
import { wrapScope } from './protocol';
import { installWasmMemoryProbe, wasmMemoryBytes } from './wasmMemory';

// Before the physics module instantiates its WASM: lets the host report linear-memory growth.
installWasmMemoryProbe();
const scope = self as unknown as DedicatedWorkerGlobalScope;
// Diagnostics hook for memory measurements (devtools / Playwright `worker.evaluate`); read-only.
(scope as unknown as { __imWorkerMemory?: () => { wasmBytes: number } }).__imWorkerMemory = () => ({ wasmBytes: wasmMemoryBytes() });
const loadDeps = () => import('./deps.real').then((m) => m.realEvalDeps);
if (scope.name === 'im-live') createLiveWorkerHost(wrapScope(scope), loadDeps);
else createEvalWorkerHost(wrapScope(scope), loadDeps, { memoryProbe: wasmMemoryBytes });
