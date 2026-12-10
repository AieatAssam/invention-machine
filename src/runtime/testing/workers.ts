/** Test helpers: loopback evaluation workers with interception hooks. */
import { Rng } from '../../core';
import type { EvalDeps } from '../deps';
import { createEvalWorkerHost } from '../evalHost';
import { createLoopbackWorker, type LoopbackWorker } from '../loopback';
import type { EvalMainToWorker, EvalWorkerToMain, WorkerLike } from '../protocol';

export interface FakeWorkerFarm {
  createWorker: (index: number) => WorkerLike;
  spawned: number;
  terminated: number;
  /** Messages main → worker, by type. */
  sent: Record<string, number>;
  workers: LoopbackWorker[];
}

export interface FarmOptions {
  /** Seeded random latency (ms) per message. */
  latencySeed?: number;
  maxLatency?: number;
  sliceMs?: number;
  /** Crash the worker when it starts a genome with meta.mode === 'crash'. */
  crashOnMode?: boolean;
  /** Never deliver results for meta.mode === 'hang' (simulates a stuck worker). */
  hangOnMode?: boolean;
  /** Never acknowledge cancels (simulates a worker stuck in one long step). */
  ignoreCancel?: boolean;
  /** Per-worker WASM memory probe (worker index → bytes), reported with results. */
  memoryProbe?: (workerIndex: number) => number;
}

export function createFarm(deps: EvalDeps, o: FarmOptions = {}): FakeWorkerFarm {
  const rng = new Rng(o.latencySeed ?? 1);
  const farm: FakeWorkerFarm = {
    spawned: 0, terminated: 0, sent: {}, workers: [],
    createWorker: () => {
      const workerIndex = farm.spawned++;
      const memoryProbe = o.memoryProbe ? () => o.memoryProbe!(workerIndex) : undefined;
      const lb = createLoopbackWorker(
        (scope) => createEvalWorkerHost(scope, deps, { throttle: { sliceMs: o.sliceMs ?? 1, sleepMs: 0 }, yieldEvery: 8, memoryProbe }),
        { latency: o.latencySeed != null ? () => rng.range(0, o.maxLatency ?? 3) : undefined },
      );
      farm.workers.push(lb);
      const modes = new Map<number, string>();
      let stuck = false;
      const w: WorkerLike = {
        postMessage(m, t) {
          const msg = m as EvalMainToWorker;
          farm.sent[msg.type] = (farm.sent[msg.type] ?? 0) + 1;
          if (msg.type === 'eval') for (const task of msg.tasks) modes.set(task.taskId, String(task.genome.meta?.mode ?? 'ok'));
          if (msg.type === 'cancel' && o.ignoreCancel) return;
          lb.postMessage(m, t);
        },
        listen(onMessage, onError) {
          lb.listen((raw) => {
            const msg = raw as EvalWorkerToMain;
            if (stuck) return;
            if (msg.type === 'started' && o.crashOnMode && modes.get(msg.taskId) === 'crash') {
              onMessage(raw);
              lb.crash(new Error('simulated worker crash'));
              return;
            }
            if (msg.type === 'started' && o.hangOnMode && modes.get(msg.taskId) === 'hang') { onMessage(raw); stuck = true; return; }
            onMessage(raw);
          }, onError);
        },
        terminate() { farm.terminated++; lb.terminate(); },
      };
      return w;
    },
  };
  return farm;
}
