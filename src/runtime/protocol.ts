/**
 * Worker message protocols and the transport abstraction.
 *
 * `WorkerLike` is the main-thread view of a worker; `HostScope` is the
 * worker-side view of its global scope. Both are tiny so the protocol can be
 * unit-tested in Node via the in-process loopback (`loopback.ts`).
 * No SharedArrayBuffer anywhere: replays/frames move as transferred ArrayBuffers.
 */
import type {
  ChallengeSpec, EvalOptions, EvalResult, Frame, Genome, IntegrityFlag, SceneDescription, ScoreBreakdown,
} from '../core';
import type { Throttle } from './perf';

// ───────────────────────────── transport ─────────────────────────────

export interface WorkerLike {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  /** Register handlers (called once by the owner). */
  listen(onMessage: (msg: unknown) => void, onError: (err: unknown) => void): void;
  terminate(): void;
}

export interface HostScope {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  onMessage(handler: (msg: unknown) => void): void;
  /** True once the worker was terminated (in-process transports only; real workers just stop). */
  isClosed?(): boolean;
}

/** Adapt a DOM Worker. */
export function wrapWorker(w: Worker): WorkerLike {
  return {
    postMessage: (m, t) => (t && t.length ? w.postMessage(m, t) : w.postMessage(m)),
    listen(onMessage, onError) {
      w.onmessage = (ev: MessageEvent) => onMessage(ev.data);
      w.onerror = (ev: ErrorEvent) => { ev.preventDefault?.(); onError(ev.error ?? new Error(ev.message || 'worker error')); };
      w.onmessageerror = () => onError(new Error('worker message could not be deserialised'));
    },
    terminate: () => w.terminate(),
  };
}

/** Adapt a DedicatedWorkerGlobalScope (`self` inside a worker). */
export function wrapScope(scope: {
  postMessage(m: unknown, t?: Transferable[]): void;
  addEventListener(type: 'message', cb: (ev: MessageEvent) => void): void;
}): HostScope {
  return {
    postMessage: (m, t) => (t && t.length ? scope.postMessage(m, t) : scope.postMessage(m)),
    onMessage: (h) => scope.addEventListener('message', (ev) => h(ev.data)),
  };
}

// ───────────────────────────── evaluation worker ─────────────────────────────

export interface EvalTaskMsg { taskId: number; specId: number; genome: Genome; opts: EvalOptions }

export type EvalMainToWorker =
  /** Sent once per worker per challenge spec (not per genome). */
  | { type: 'spec'; specId: number; spec: ChallengeSpec }
  | { type: 'forget-spec'; specId: number }
  /** A small chunk of tasks (dynamic dispatch: the pool hands out more as chunks finish). */
  | { type: 'eval'; tasks: EvalTaskMsg[] }
  /** Drop these tasks if queued, abort if running; replies 'cancelled'. */
  | { type: 'cancel'; taskIds: number[] }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'throttle'; throttle: Throttle }
  /** Load the physics module and compile its WASM now (idle warm-up before the first task). Replies 'ready'. */
  | { type: 'warmup' };

export type EvalWorkerToMain =
  /** WASM initialised (after a 'warmup' or before the first eval). `wasmBytes`: linear memory in use, when known. */
  | { type: 'ready'; wasmBytes?: number }
  | { type: 'started'; taskId: number }
  /**
   * Replay buffers are transferred. `wasmBytes`: the worker's WASM linear memory after the task
   * (it never shrinks; the pool recycles workers whose memory has grown, see WorkerPoolOptions).
   */
  | { type: 'result'; taskId: number; result: EvalResult; wasmBytes?: number }
  | { type: 'cancelled'; taskIds: number[] }
  /** Unrecoverable in-worker failure (e.g. physics init). */
  | { type: 'fatal'; message: string };

// ───────────────────────────── live simulation worker ─────────────────────────────

export interface LiveLoadOptions { seed: number; variationIndex?: number; difficulty?: string }

export type LiveMainToWorker =
  | { type: 'load'; reqId: number; spec: ChallengeSpec; genome: Genome | null; opts: LiveLoadOptions }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'step'; steps: number }
  | { type: 'speed'; speed: number }
  | { type: 'restart' }
  | { type: 'seek'; time: number }
  /** Frame consumed (backpressure: the host keeps ≤ 2 frames in flight). */
  | { type: 'ack' }
  | { type: 'dispose' };

export interface LiveStatus {
  /** Scored time, s (negative while settling). */
  time: number;
  simSteps: number;
  playing: boolean;
  speed: number;
  done: boolean;
  integrity: IntegrityFlag[];
  disqualified: string | null;
}

export interface LiveInfo { dt: number; duration: number; settleTime: number }

export type LiveWorkerToMain =
  | { type: 'loaded'; reqId: number; scene: SceneDescription; info: LiveInfo }
  /** Frame arrays are transferred. `signalNames` is sent only when the set of signals changes. */
  | { type: 'frame'; frame: Frame; status: LiveStatus; signalNames?: string[] }
  | { type: 'finished'; score: ScoreBreakdown | null; status: LiveStatus }
  | { type: 'error'; reqId?: number; message: string };

export function frameTransferables(f: Frame): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  for (const a of [f.transforms, f.velocities, f.jointState, f.contacts, f.energy, f.signals]) {
    if (a && a.buffer instanceof ArrayBuffer && !out.includes(a.buffer)) out.push(a.buffer);
  }
  return out;
}

/** Copy a frame into fresh, individually-owned buffers (physics may reuse its own). */
export function cloneFrame(f: Frame): Frame {
  const c: Frame = {
    time: f.time,
    transforms: f.transforms.slice(),
    velocities: f.velocities.slice(),
    jointState: f.jointState.slice(),
    contacts: f.contacts.slice(),
    energy: f.energy.slice(),
  };
  if (f.signals) c.signals = f.signals.slice();
  return c;
}

export function abortError(): Error {
  if (typeof DOMException !== 'undefined') return new DOMException('The operation was aborted.', 'AbortError');
  const e = new Error('The operation was aborted.');
  e.name = 'AbortError';
  return e;
}

export function isAbortError(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as { name?: string }).name === 'AbortError';
}
