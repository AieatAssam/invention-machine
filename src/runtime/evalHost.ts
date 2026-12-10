/**
 * Evaluation worker host logic (transport-agnostic, unit-testable in Node).
 * `sim.worker.ts` binds it to the real worker scope.
 *
 * - Lazy WASM init on the first `eval`, or earlier on a 'warmup' message (idle pre-start).
 * - Specs cached by id (sent once per worker per experiment).
 * - Runs tasks sequentially, time-sliced (`throttle.sliceMs`) so cancel /
 *   pause / throttle messages are honoured between slices.
 * - `maxWallMs` is measured in BUSY time (a BusyClock that stops while the host sleeps for the
 *   throttle duty cycle, is paused or yields), so a hidden, throttled tab cannot turn a normal
 *   evaluation into a 'timeout'. It stays a safety abort only (see WorkerPool).
 * - Reports its WASM linear-memory size with each result (when a memory probe is given) so the
 *   pool can recycle workers whose memory has grown.
 */
import type { ChallengeSpec } from '../core';
import { type DepsSource, type EvalDeps, loaderFor } from './deps';
import { evaluateGenomeSteps, invalidResult, resultTransferables, withResolveCache } from './evaluate';
import type { Throttle } from './perf';
import type { EvalMainToWorker, EvalTaskMsg, EvalWorkerToMain, HostScope } from './protocol';
import { BusyClock, Gate, type Clock, realClock, sleep, yieldToEventLoop } from './schedule';

export interface EvalHostOptions {
  clock?: Clock;
  throttle?: Throttle;
  yieldEvery?: number;
  /** Bytes of WASM linear memory in use (reported to the pool with every result). */
  memoryProbe?: () => number;
}

export function createEvalWorkerHost(scope: HostScope, depsSource: DepsSource<EvalDeps>, options: EvalHostOptions = {}): void {
  const clock = options.clock ?? realClock;
  const load = loaderFor(depsSource);
  const specs = new Map<number, ChallengeSpec>();
  const queue: EvalTaskMsg[] = [];
  const cancelled = new Set<number>();
  const gate = new Gate();
  let throttle: Throttle = options.throttle ?? { sliceMs: 40, sleepMs: 0 };
  let deps: EvalDeps | null = null;
  let running = false;
  let fatal: string | null = null;

  const post = (m: EvalWorkerToMain, t?: Transferable[]) => { if (!scope.isClosed?.()) scope.postMessage(m, t); };
  const memory = (): number | undefined => {
    if (!options.memoryProbe) return undefined;
    try { const b = options.memoryProbe(); return Number.isFinite(b) && b > 0 ? b : undefined; } catch { return undefined; }
  };
  const closed = () => !!scope.isClosed?.();

  scope.onMessage((raw) => {
    const msg = raw as EvalMainToWorker;
    switch (msg.type) {
      case 'spec': specs.set(msg.specId, msg.spec); break;
      case 'forget-spec': specs.delete(msg.specId); break;
      case 'eval': queue.push(...msg.tasks); void run(); break;
      case 'cancel': {
        const dropped: number[] = [];
        for (const id of msg.taskIds) {
          const i = queue.findIndex((t) => t.taskId === id);
          if (i >= 0) { queue.splice(i, 1); dropped.push(id); } else cancelled.add(id);
        }
        // Running tasks acknowledge when they actually stop; queued ones right away.
        if (dropped.length) post({ type: 'cancelled', taskIds: dropped });
        if (!running && cancelled.size) { post({ type: 'cancelled', taskIds: [...cancelled] }); cancelled.clear(); }
        break;
      }
      case 'pause': gate.close(); break;
      case 'resume': gate.open(); break;
      case 'throttle': throttle = msg.throttle; break;
      case 'warmup': void run(); break;
    }
  });

  /** Load + initialise the physics module once (shared by 'warmup' and the first 'eval'). */
  async function ensureDeps(): Promise<void> {
    if (deps || fatal) return;
    try {
      const d = await load();
      await d.initPhysics();
      deps = withResolveCache(d);
      post({ type: 'ready', wasmBytes: memory() });
    } catch (e) {
      fatal = e instanceof Error ? e.message : String(e);
    }
  }

  async function run(): Promise<void> {
    if (running) return;
    running = true;
    try {
      await ensureDeps();
      if (fatal) {
        // A warm-up failure is reported when a task needs the deps (the pool turns it into an error).
        if (queue.length) { post({ type: 'fatal', message: fatal }); queue.length = 0; }
        return;
      }
      while (queue.length && !closed()) {
        const task = queue.shift()!;
        await gate.wait();
        if (cancelled.delete(task.taskId)) { post({ type: 'cancelled', taskIds: [task.taskId] }); continue; }
        const spec = specs.get(task.specId);
        post({ type: 'started', taskId: task.taskId });
        if (!spec) {
          post({ type: 'result', taskId: task.taskId, result: invalidResult(task.genome, '', ['invalid-genome'], { id: 'runtime:no-spec', label: 'Worker has no challenge spec for this task' }) });
          continue;
        }
        const busy = new BusyClock(clock.now);
        const gen = evaluateGenomeSteps(deps!, spec, task.genome, task.opts, { now: busy.now, yieldEvery: options.yieldEvery });
        let sliceStart = clock.now();
        let aborted = false;
        for (;;) {
          const r = busy.run(() => gen.next());
          if (r.done) {
            post({ type: 'result', taskId: task.taskId, result: r.value, wasmBytes: memory() }, resultTransferables(r.value));
            break;
          }
          if (clock.now() - sliceStart >= throttle.sliceMs) {
            if (throttle.sleepMs > 0) await sleep(throttle.sleepMs, clock); else await yieldToEventLoop();
            await gate.wait();
            sliceStart = clock.now();
            if (closed() || cancelled.has(task.taskId)) { aborted = true; gen.return(undefined as never); break; }
          }
        }
        if (aborted && cancelled.delete(task.taskId)) post({ type: 'cancelled', taskIds: [task.taskId] });
      }
    } finally {
      running = false;
      if (cancelled.size) { post({ type: 'cancelled', taskIds: [...cancelled] }); cancelled.clear(); }
    }
  }
}
