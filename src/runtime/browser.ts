/**
 * Browser wiring: real workers, feature detection and the default backend.
 * (Kept separate so Node code paths never touch `new Worker`.)
 */
import type { EvalBackend } from './backend';
import type { EvalDeps } from './deps';
import { LiveSimulation } from './live';
import { createLiveWorkerHost } from './liveHost';
import { createLoopbackWorker } from './loopback';
import { MainThreadBackend } from './mainThread';
import type { HardwareInfo, PerfMode } from './perf';
import { WorkerPool, type WorkerPoolOptions } from './pool';
import { type WorkerLike, wrapWorker } from './protocol';

let moduleWorkerSupport: boolean | null = null;

/** True when `new Worker(url, { type: 'module' })` is supported. */
export function supportsModuleWorkers(): boolean {
  if (moduleWorkerSupport != null) return moduleWorkerSupport;
  moduleWorkerSupport = false;
  if (typeof Worker === 'undefined') return false;
  try {
    const opts = { get type() { moduleWorkerSupport = true; return 'module' as const; } };
    // An unparsable URL: the options dictionary (and so the `type` getter) is read
    // before URL parsing throws, so no worker is created and no CSP report fires.
    new Worker('http://[', opts).terminate();
  } catch { /* unsupported or blocked */ }
  return moduleWorkerSupport;
}

export function createEvalWorker(): WorkerLike {
  return wrapWorker(new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module', name: 'im-eval' }));
}

export function createLiveWorker(): WorkerLike {
  return wrapWorker(new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module', name: 'im-live' }));
}

const loadRealEvalDeps = (): Promise<EvalDeps> => import('./deps.real').then((m) => m.realEvalDeps);

/** Worker pool when module workers exist, otherwise the time-sliced main-thread backend. */
export function createDefaultBackend(
  perfMode: PerfMode = 'balanced',
  opts: Partial<Omit<WorkerPoolOptions, 'createWorker' | 'perfMode'>> & { hardware?: HardwareInfo } = {},
): EvalBackend {
  if (supportsModuleWorkers()) return new WorkerPool({ ...opts, perfMode, createWorker: createEvalWorker });
  return new MainThreadBackend(loadRealEvalDeps, { perfMode });
}

/** Live simulation in a worker (or in-process when module workers are unavailable). */
export function createDefaultLiveSimulation(): LiveSimulation {
  const createWorker = supportsModuleWorkers()
    ? createLiveWorker
    : () => createLoopbackWorker((scope) => createLiveWorkerHost(scope, loadRealEvalDeps), { clone: false });
  return new LiveSimulation({ createWorker });
}

/** Full runtime deps (dynamic import keeps physics WASM out of the initial bundle). */
export function loadRealDeps(): Promise<import('./deps').RuntimeDeps> {
  return import('./deps.real').then((m) => m.realRuntimeDeps);
}
