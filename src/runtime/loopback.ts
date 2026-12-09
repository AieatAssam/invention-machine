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

  // One FIFO queue per direction, drained by a single timer: delivery order is
  // exactly send order even with random latency (separate timers would not guarantee it).
  type Item = { at: number; payload: unknown };
  const queues: Record<'main' | 'host', { items: Item[]; timer: ReturnType<typeof setTimeout> | null }> = {
    main: { items: [], timer: null }, host: { items: [], timer: null },
  };

  const deliver = (dir: 'main' | 'host', payload: unknown) => {
    if (dir === 'main') {
      if (toMain) toMain(payload); else pendingToMain.push(payload);
    } else {
      for (const h of toHost) {
        try { h(payload); } catch (e) { crash(e); return; }
      }
    }
  };

  const drain = (dir: 'main' | 'host') => {
    const q = queues[dir];
    q.timer = null;
    if (dead) return;
    const now = Date.now();
    while (q.items.length && q.items[0].at <= now && !dead) deliver(dir, q.items.shift()!.payload);
    arm(dir);
  };

  const arm = (dir: 'main' | 'host') => {
    const q = queues[dir];
    if (q.timer != null || !q.items.length || dead) return;
    q.timer = setTimeout(() => drain(dir), Math.max(0, q.items[0].at - Date.now()));
  };

  const send = (msg: unknown, transfer: Transferable[] | undefined, dir: 'main' | 'host') => {
    if (dead) return;
    const payload = doClone ? structuredClone(msg, { transfer: transfer as Transferable[] | undefined } as StructuredSerializeOptions) : msg;
    const q = queues[dir];
    const last = q.items.length ? q.items[q.items.length - 1].at : 0;
    const at = Math.max(Date.now() + Math.max(0, opts.latency?.() ?? 0), last);
    q.items.push({ at, payload });
    arm(dir);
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
