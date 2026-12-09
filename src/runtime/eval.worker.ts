/// <reference lib="webworker" />
/**
 * Evaluation worker (ES module worker). Physics / challenge modules are loaded
 * lazily on the first task; WASM is initialised once per worker.
 */
import { createEvalWorkerHost } from './evalHost';
import { wrapScope } from './protocol';

createEvalWorkerHost(
  wrapScope(self as unknown as DedicatedWorkerGlobalScope),
  () => import('./deps.real').then((m) => m.realEvalDeps),
);
