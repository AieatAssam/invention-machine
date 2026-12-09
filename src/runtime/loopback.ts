/**
 * In-process worker transport: connects a worker host to a `WorkerLike` on the
 * same thread with asynchronous, FIFO, structured-clone delivery (transfer
 * lists honoured, so detached-buffer bugs surface in tests). Used for Node
 * tests and as the no-module-worker fallback for the live simulation.
 */
import type { HostScope, WorkerLike } from './protocol';

export interface LoopbackOptions {
  /** Delivery latency in ms per message (default 0 → next macrotask). Order is preserved per direction. */
  latency?: () => number;
  /** Structured-clone messages (default true). */
  clone?: boolean;
}

export interface LoopbackWorker extends WorkerLike {
  readonly terminated: boolean;
  /** Simulate an uncaught error inside the worker: fires onError and stops all delivery. */
  crash(err?: unknown): void;
}

export function createLoopbackWorker(init: (scope: HostScope) => void, opts: LoopbackOptions = {}): LoopbackWorker {
  const doClone = opts.clone ?? true;
  let dead = false;
  let toMain: ((m: unknown) => void) | null = null;
  let onErr: ((e: unknown) => void) | null = null;
  const toHost: ((m: unknown) => void)[] = [];
  const pendingToMain: unknown[] = [];
  let lastMain = 0;
  let lastHost = 0;

  const send = (msg: unknown, transfer: Transferable[] | undefined, dir: 'main' | 'host') => {
    if (dead) return;
    const payload = doClone ? structuredClone(msg, { transfer: transfer as Transferable[] | undefined } as StructuredSerializeOptions) : msg;
    const now = Date.now();
    const lat = Math.max(0, opts.latency?.() ?? 0);
    const at = Math.max(now + lat, dir === 'main' ? lastMain : lastHost);
    if (dir === 'main') lastMain = at; else lastHost = at;
    setTimeout(() => {
      if (dead) return;
      if (dir === 'main') {
        if (toMain) toMain(payload); else pendingToMain.push(payload);
      } else {
        for (const h of toHost) {
          try { h(payload); } catch (e) { crash(e); return; }
        }
      }
    }, at - now);
  };

  const crash = (err?: unknown) => {
    if (dead) return;
    dead = true;
    const cb = onErr;
    setTimeout(() => cb?.(err ?? new Error('worker crashed')), 0);
  };

  const scope: HostScope = {
    postMessage: (m, t) => send(m, t, 'main'),
    onMessage: (h) => { toHost.push(h); },
    isClosed: () => dead,
  };
  try { init(scope); } catch (e) { crash(e); }

  return {
    get terminated() { return dead; },
    postMessage: (m, t) => send(m, t, 'host'),
    listen(onMessage, onError) {
      toMain = onMessage; onErr = onError;
      for (const m of pendingToMain.splice(0)) onMessage(m);
    },
    terminate() { dead = true; },
    crash,
  };
}
