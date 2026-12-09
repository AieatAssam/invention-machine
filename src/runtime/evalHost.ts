/**
 * Evaluation worker host logic (transport-agnostic, unit-testable in Node).
 * `eval.worker.ts` binds it to the real worker scope.
 *
 * - Lazy WASM init on the first `eval`.
 * - Specs cached by id (sent once per worker per experiment).
 * - Runs tasks sequentially, time-sliced (`throttle.sliceMs`) so cancel /
 *   pause / throttle messages are honoured between slices.
 */
import type { ChallengeSpec } from '../core';
import { type DepsSource, type EvalDeps, loaderFor } from './deps';
import { evaluateGenomeSteps, invalidResult, resultTransferables, withResolveCache } from './evaluate';
import type { Throttle } from './perf';
import type { EvalMainToWorker, EvalTaskMsg, EvalWorkerToMain, HostScope } from './protocol';
import { Gate, type Clock, realClock, sleep, yieldToEventLoop } from './schedule';

export interface EvalHostOptions { clock?: Clock; throttle?: Throttle; yieldEvery?: number }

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
    }
  });

  async function run(): Promise<void> {
    if (running) return;
    running = true;
    try {
      if (!deps && !fatal) {
        try {
          const d = await load();
          await d.initPhysics();
          deps = withResolveCache(d);
          post({ type: 'ready' });
        } catch (e) {
          fatal = e instanceof Error ? e.message : String(e);
        }
      }
      if (fatal) { post({ type: 'fatal', message: fatal }); queue.length = 0; return; }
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
        const gen = evaluateGenomeSteps(deps!, spec, task.genome, task.opts, { now: clock.now, yieldEvery: options.yieldEvery });
        let sliceStart = clock.now();
        let aborted = false;
        for (;;) {
          const r = gen.next();
          if (r.done) {
            post({ type: 'result', taskId: task.taskId, result: r.value }, resultTransferables(r.value));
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
