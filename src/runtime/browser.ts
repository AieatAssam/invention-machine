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

/**
 * Run `fn` when the page is idle (requestIdleCallback with a deadline, else a timer), after
 * `delayMs`. Returns a cancel function.
 */
export function whenIdle(fn: () => void, delayMs = 1500, timeoutMs = 4000): () => void {
  let cancelled = false;
  let idleHandle: number | null = null;
  const g = globalThis as unknown as {
    requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
    cancelIdleCallback?: (h: number) => void;
  };
  const timer = setTimeout(() => {
    if (cancelled) return;
    if (g.requestIdleCallback) idleHandle = g.requestIdleCallback(() => { if (!cancelled) fn(); }, { timeout: timeoutMs });
    else fn();
  }, delayMs);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    if (idleHandle != null) g.cancelIdleCallback?.(idleHandle);
  };
}

export interface DefaultBackendOptions extends Partial<Omit<WorkerPoolOptions, 'createWorker' | 'perfMode'>> {
  hardware?: HardwareInfo;
  /**
   * Warm the evaluation workers up (spawn + compile the physics WASM) when the page is first idle,
   * so pressing Start does not pay for it (M5). Default true in browsers.
   */
  warmUpWhenIdle?: boolean;
}

/** Worker pool when module workers exist, otherwise the time-sliced main-thread backend. */
export function createDefaultBackend(perfMode: PerfMode = 'balanced', opts: DefaultBackendOptions = {}): EvalBackend {
  const { warmUpWhenIdle = true, ...poolOpts } = opts;
  const backend: EvalBackend = supportsModuleWorkers()
    ? new WorkerPool({ ...poolOpts, perfMode, createWorker: createEvalWorker })
    // The main-thread fallback is not warmed: loading physics there would block the UI thread.
    : new MainThreadBackend(loadRealEvalDeps, { perfMode });
  if (warmUpWhenIdle && backend.kind === 'workers' && typeof window !== 'undefined') {
    whenIdle(() => { void backend.warmUp?.(); });
  }
  return backend;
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
