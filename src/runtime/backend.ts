/** The evaluation backend interface shared by the worker pool and the main-thread fallback. */
import type { ChallengeSpec, EvalOptions, EvalResult, Evaluator, Genome } from '../core';
import type { PerfMode } from './perf';

export interface ThroughputStats {
  /** Completed evaluations per second over the rolling window. */
  evalsPerSec: number;
  /** Physics steps per second over the rolling window. */
  stepsPerSec: number;
  /** Busy fraction (0..1) of each worker over the window (one entry for the main-thread fallback). */
  utilisation: number[];
  meanUtilisation: number;
  workers: number;
  queued: number;
  inFlight: number;
  /** Total evaluations completed since creation. */
  completed: number;
  /** Total worker crashes / hard timeouts recovered from. */
  crashes: number;
  windowMs: number;
  /** (optional) Evaluations that hit the wall-clock SAFETY limit even after retries (infrastructure problem). */
  safetyTimeouts?: number;
  /** (optional) Workers replaced to release memory (periodic / memory threshold / idle / recycle()). */
  recycled?: number;
  /** (optional) WASM linear memory per live worker, bytes (0 = not reported yet). */
  wasmBytes?: number[];
}

/**
 * Streaming hook: called once per genome as soon as its result is final (completion order, not
 * input order; `index` is the genome's position in the submitted batch). The batch promise still
 * resolves with all results in input order. Results carry their replay (if recorded) at this point;
 * copy what you need — wrappers may strip replays from the batch afterwards.
 */
export type ResultListener = (index: number, result: EvalResult) => void;

/** An Evaluator bound to one challenge + evaluation options, with its own pause switch. */
export interface BoundEvaluator extends Evaluator {
  /** Stop dispatching this binding's queued tasks (in-flight chunks finish). */
  pause(): void;
  resume(): void;
  readonly paused: boolean;
  /**
   * Evaluate with per-call option overrides (e.g. champion re-check: variation 'all', record).
   * `onResult` (optional) streams each result as it completes (see ResultListener).
   */
  evaluateWith(genomes: Genome[], overrides: Partial<EvalOptions>, signal?: AbortSignal, onResult?: ResultListener): Promise<EvalResult[]>;
}

export interface EvalBackend {
  readonly kind: 'workers' | 'main-thread';
  /** Order-preserving batch evaluation. Rejects with AbortError when `signal` aborts. `onResult` streams results. */
  evaluate(spec: ChallengeSpec, genomes: Genome[], opts: EvalOptions, signal?: AbortSignal, onResult?: ResultListener): Promise<EvalResult[]>;
  bind(spec: ChallengeSpec, opts: EvalOptions): BoundEvaluator;
  /** Global pause (all bindings). */
  pause(): void;
  resume(): void;
  readonly paused: boolean;
  setPerfMode(mode: PerfMode): void;
  readonly perfMode: PerfMode;
  /** Tab hidden → throttle harder. */
  setBackground(hidden: boolean): void;
  stats(): ThroughputStats;
  /**
   * (optional) Start workers and compile the physics WASM now, so the first evaluation does not pay
   * for it (call at idle before Start). Resolves when the workers are ready (never rejects).
   */
  warmUp?(): Promise<void>;
  /**
   * (optional) Replace workers with fresh ones to release their memory (WASM linear memory never
   * shrinks). Idle workers are replaced now, busy ones after their current tasks. Results are
   * unaffected. Call on Reset.
   */
  recycle?(): void;
  dispose(): void;
}

/** Rolling-window throughput accounting. */
export class ThroughputMeter {
  private samples: { t: number; steps: number; slot: number; busyMs: number }[] = [];
  completed = 0;
  constructor(private readonly windowMs = 5000) {}

  record(t: number, steps: number, slot: number, busyMs: number): void {
    this.completed++;
    this.samples.push({ t, steps, slot, busyMs });
    this.prune(t);
  }

  private prune(now: number): void {
    const cut = now - this.windowMs;
    let i = 0;
    while (i < this.samples.length && this.samples[i].t < cut) i++;
    if (i) this.samples.splice(0, i);
  }

  snapshot(now: number, slots: number, extra: { queued: number; inFlight: number; crashes: number; since?: number }): ThroughputStats {
    this.prune(now);
    // Window actually covered: from creation (if younger than the window) to now.
    const span = Math.max(1, Math.min(this.windowMs, now - (extra.since ?? now - this.windowMs)));
    let steps = 0;
    const busy = new Array(Math.max(1, slots)).fill(0);
    for (const s of this.samples) { steps += s.steps; if (s.slot < busy.length) busy[s.slot] += s.busyMs; }
    const utilisation = busy.map((b) => Math.min(1, b / span));
    return {
      evalsPerSec: (this.samples.length * 1000) / span,
      stepsPerSec: (steps * 1000) / span,
      utilisation,
      meanUtilisation: utilisation.reduce((a, b) => a + b, 0) / utilisation.length,
      workers: slots,
      queued: extra.queued,
      inFlight: extra.inFlight,
      completed: this.completed,
      crashes: extra.crashes,
      windowMs: span,
    };
  }
}
