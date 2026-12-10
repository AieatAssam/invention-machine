/**
 * WorkerPool: order-preserving, cancellable, crash-tolerant parallel evaluation.
 *
 * - Adaptive size from perf mode + hardware; workers spawn lazily.
 * - Challenge spec sent once per worker per spec (tracked per worker, LRU-capped).
 * - Dynamic dispatch of small chunks (work stealing: idle workers pull the next
 *   chunk, so a slow candidate never stalls the batch).
 * - Results are written by input index → deterministic regardless of worker
 *   count or completion order.
 * - Cancellation (AbortSignal): queued tasks dropped; running tasks get a
 *   cooperative 'cancel'; workers that do not acknowledge within
 *   `cancelGraceMs` (stuck inside a long simulation) are terminated & respawned.
 * - Wall-clock limit = SAFETY abort only, never a scoring rule (determinism, L14): soft
 *   (maxWallMs, measured by the worker in busy time, reports 'timeout') and hard (watchdog
 *   terminates the worker; its limit is scaled by the throttle duty cycle). A timed-out task is
 *   RETRIED (`timeoutRetries`, each retry on a doubled budget, a hard timeout on a fresh worker);
 *   only if every attempt times out does it surface — as a flagged infrastructure failure
 *   (integrity 'timeout', `disqualified.id` 'runtime:timeout' / 'runtime:hard-timeout', counted in
 *   `stats().safetyTimeouts`, see isSafetyTimeout) or, with `safetyTimeoutPolicy: 'fail'`, as a
 *   rejected batch (EvaluationTimeoutError). What a candidate scores is decided by step counts and
 *   complexity limits only (physics duration/timestep, genome build rules).
 * - Crash recovery: the task that was running becomes invalid, the rest of the
 *   worker's chunk is requeued, the worker is respawned.
 * - Memory (M11): WASM linear memory never shrinks, so workers are replaced with fresh ones
 *   (between tasks — results are unaffected) after `recycleAfterEvals` evaluations, when their
 *   reported WASM memory exceeds `recycleWasmBytes`, after `idleRecycleMs` of pool idleness, and
 *   on `recycle()` (Reset).
 * - `warmUp()` spawns the workers and compiles the WASM ahead of the first task (M5).
 * - Streaming: `onResult` listeners see each result as soon as it is final (M5).
 */
import type { ChallengeSpec, EvalOptions, EvalResult, Genome } from '../core';
import { type BoundEvaluator, type EvalBackend, type ResultListener, ThroughputMeter, type ThroughputStats } from './backend';
import { invalidResult } from './evaluate';
import { type HardwareInfo, type PerfMode, type Throttle, detectHardware, poolSizeFor, throttleFor } from './perf';
import { abortError, type EvalMainToWorker, type EvalWorkerToMain, type WorkerLike } from './protocol';
import { type Clock, realClock } from './schedule';

export interface WorkerPoolOptions {
  createWorker: (index: number) => WorkerLike;
  perfMode?: PerfMode;
  /** Fixed pool size (overrides perf-mode sizing). */
  size?: number;
  hardware?: HardwareInfo;
  /** Per-task wall-time limit (ms). Default 60 000. */
  taskTimeoutMs?: number;
  /** Extra time after taskTimeoutMs before the watchdog kills the worker. Default 3 000. */
  hardTimeoutGraceMs?: number;
  /** Time a worker has to acknowledge a cancel before it is terminated. Default 300. */
  cancelGraceMs?: number;
  /** A worker that has not started its first task within this time is considered stuck. Default 30 000. */
  startTimeoutMs?: number;
  maxChunk?: number;
  /** Unattributable crashes in a row before the pool gives up. Default 5. */
  maxConsecutiveCrashes?: number;
  maxSpecsPerWorker?: number;
  /** Watchdog period. Default 200 ms. */
  watchdogMs?: number;
  clock?: Clock;
  windowMs?: number;
  /** Retries of a task that hit the wall-clock safety limit (each on a doubled budget). Default 2. */
  timeoutRetries?: number;
  /** After all retries: 'flag' delivers a flagged invalid result (default); 'fail' rejects the batch. */
  safetyTimeoutPolicy?: 'flag' | 'fail';
  /** Replace a worker after this many evaluations (0 disables). Default 400. */
  recycleAfterEvals?: number;
  /** Replace a worker once its reported WASM memory reaches this many bytes (0 disables). Default 256 MiB. */
  recycleWasmBytes?: number;
  /** Replace used workers after the pool has been idle this long (ms; 0 disables). Default 20 000. */
  idleRecycleMs?: number;
}

/** Rejection of a batch under `safetyTimeoutPolicy: 'fail'`. */
export class EvaluationTimeoutError extends Error {
  override readonly name = 'EvaluationTimeoutError';
  constructor(readonly genomeId: string, readonly attempts: number, readonly limitMs: number) {
    super(`Evaluation of ${genomeId || 'a candidate'} exceeded the ${Math.round(limitMs / 1000)} s safety limit ${attempts} times; this device is too slow or overloaded for it (results would depend on device speed)`);
  }
}

/** True when a result is a wall-clock safety abort (an infrastructure failure, not a physics verdict). */
export function isSafetyTimeout(r: Pick<EvalResult, 'integrity'>): boolean {
  return Array.isArray(r.integrity) && r.integrity.includes('timeout');
}

interface Group { paused: boolean }

interface Batch {
  results: EvalResult[];
  remaining: number;
  settled: boolean;
  resolve: (r: EvalResult[]) => void;
  reject: (e: unknown) => void;
  cleanup: () => void;
  onResult?: ResultListener;
}

interface Task {
  id: number;
  batch: Batch;
  index: number;
  genome: Genome;
  opts: EvalOptions;
  specId: number;
  spec: ChallengeSpec;
  group: Group;
  /** Safety-timeout retries used so far. */
  attempts: number;
}

interface Slot {
  index: number;
  worker: WorkerLike;
  incarnation: number;
  tasks: Map<number, Task>;
  current: { taskId: number; start: number } | null;
  dispatchedAt: number;
  startedAny: boolean;
  specs: number[];
  cancelPending: Set<number>;
  cancelTimer: unknown;
  retiring: boolean;
  /** Evaluations completed by the current incarnation. */
  evals: number;
  /** Last reported WASM linear memory (bytes). */
  wasmBytes: number;
  /** Replace this worker once it has no tasks (recycle()). */
  recycleWanted: boolean;
  /** A 'warmup' was requested for this incarnation / it reported 'ready'. */
  warm: boolean;
  ready: boolean;
}

const DEFAULT_GROUP: Group = { paused: false };

export class WorkerPool implements EvalBackend {
  readonly kind = 'workers' as const;
  private readonly o: Required<Omit<WorkerPoolOptions, 'size' | 'hardware' | 'perfMode'>> & Pick<WorkerPoolOptions, 'size' | 'hardware'>;
  private readonly clock: Clock;
  private slots: Slot[] = [];
  private queue: Task[] = [];
  private targetSize: number;
  private mode: PerfMode;
  private background = false;
  private throttle: Throttle;
  private globalPaused = false;
  private disposed = false;
  private fatal: Error | null = null;
  private nextTaskId = 1;
  private nextSpecId = 1;
  private specIds = new WeakMap<ChallengeSpec, number>();
  private meter: ThroughputMeter;
  private crashes = 0;
  private consecutiveCrashes = 0;
  private watchdog: unknown = null;
  private readonly createdAt: number;
  private safetyTimeouts = 0;
  private recycledCount = 0;
  private idleTimer: unknown = null;
  private warmWanted = false;
  private readyWaiters: (() => void)[] = [];

  constructor(options: WorkerPoolOptions) {
    this.o = {
      taskTimeoutMs: 60_000, hardTimeoutGraceMs: 3_000, cancelGraceMs: 300, startTimeoutMs: 30_000, maxChunk: 4,
      maxConsecutiveCrashes: 5, maxSpecsPerWorker: 8, watchdogMs: 200, clock: realClock, windowMs: 5_000,
      timeoutRetries: 2, safetyTimeoutPolicy: 'flag', recycleAfterEvals: 400, recycleWasmBytes: 256 * 1024 * 1024,
      idleRecycleMs: 20_000,
      ...options,
    } as WorkerPool['o'];
    this.clock = this.o.clock;
    this.mode = options.perfMode ?? 'balanced';
    this.targetSize = this.computeSize();
    this.throttle = throttleFor(this.mode, false);
    this.meter = new ThroughputMeter(this.o.windowMs);
    this.createdAt = this.clock.now();
  }

  get perfMode(): PerfMode { return this.mode; }
  get paused(): boolean { return this.globalPaused; }
  get size(): number { return this.targetSize; }
  /** Live worker count (workers spawn lazily). */
  get workerCount(): number { return this.slots.length; }

  private computeSize(): number {
    if (this.o.size != null) return Math.max(1, Math.floor(this.o.size));
    return poolSizeFor(this.mode, this.o.hardware ?? detectHardware());
  }

  // ───────────────────────── public API ─────────────────────────

  evaluate(spec: ChallengeSpec, genomes: Genome[], opts: EvalOptions, signal?: AbortSignal, onResult?: ResultListener): Promise<EvalResult[]> {
    return this.submit(spec, genomes, opts, DEFAULT_GROUP, signal, onResult);
  }

  bind(spec: ChallengeSpec, opts: EvalOptions): BoundEvaluator {
    const group: Group = { paused: false };
    const pool = this as WorkerPool;
    return {
      evaluate: (genomes, signal) => pool.submit(spec, genomes, opts, group, signal),
      evaluateWith: (genomes, overrides, signal, onResult) => pool.submit(spec, genomes, { ...opts, ...overrides }, group, signal, onResult),
      pause() { group.paused = true; },
      resume() { group.paused = false; pool.pump(); },
      get paused() { return group.paused; },
    };
  }

  pause(): void {
    if (this.globalPaused) return;
    this.globalPaused = true;
    for (const s of this.slots) this.post(s, { type: 'pause' });
  }

  resume(): void {
    if (!this.globalPaused) return;
    this.globalPaused = false;
    const now = this.clock.now();
    for (const s of this.slots) {
      this.post(s, { type: 'resume' });
      if (s.current) s.current.start = now;
      if (s.tasks.size) s.dispatchedAt = now;
    }
    this.pump();
  }

  setPerfMode(mode: PerfMode): void {
    this.mode = mode;
    this.targetSize = this.computeSize();
    this.applyThrottle();
    this.resize();
  }

  setBackground(hidden: boolean): void {
    this.background = hidden;
    this.applyThrottle();
  }

  stats(): ThroughputStats {
    let inFlight = 0;
    for (const s of this.slots) inFlight += s.tasks.size;
    const snap = this.meter.snapshot(this.clock.now(), Math.max(this.slots.length, 1), {
      queued: this.queue.length, inFlight, crashes: this.crashes, since: this.createdAt,
    });
    snap.safetyTimeouts = this.safetyTimeouts;
    snap.recycled = this.recycledCount;
    snap.wasmBytes = this.slots.map((s) => s.wasmBytes);
    return snap;
  }

  warmUp(): Promise<void> {
    if (this.disposed || this.fatal) return Promise.resolve();
    this.warmWanted = true;
    this.ensureSlots();
    for (const s of this.slots) this.warmSlot(s);
    return this.whenReady();
  }

  recycle(): void {
    if (this.disposed) return;
    for (const s of [...this.slots]) {
      if (this.slotIdle(s)) this.recycleSlot(s);
      else s.recycleWanted = true;
    }
  }

  private warmSlot(s: Slot): void {
    if (s.warm || s.retiring) return;
    s.warm = true;
    this.post(s, { type: 'warmup' });
  }

  private whenReady(): Promise<void> {
    if (this.disposed || this.fatal || this.slots.every((s) => s.ready || s.retiring)) return Promise.resolve();
    return new Promise((r) => this.readyWaiters.push(r));
  }

  private checkReady(): void {
    if (!this.readyWaiters.length) return;
    if (this.disposed || this.fatal || this.slots.every((s) => s.ready || s.retiring)) for (const w of this.readyWaiters.splice(0)) w();
  }

  private slotIdle(s: Slot): boolean {
    return s.tasks.size === 0 && s.cancelPending.size === 0;
  }

  /** Replace an idle worker by a fresh one (memory release). Not a crash; results are unaffected. */
  private recycleSlot(s: Slot): void {
    this.recycledCount++;
    s.recycleWanted = false;
    this.respawn(s); // re-warmed in attach() when warmUp() was requested
  }

  private shouldRecycle(s: Slot): boolean {
    if (!this.slotIdle(s)) return false;
    if (s.recycleWanted) return true;
    if (this.o.recycleAfterEvals > 0 && s.evals >= this.o.recycleAfterEvals) return true;
    return this.o.recycleWasmBytes > 0 && s.wasmBytes >= this.o.recycleWasmBytes;
  }

  private updateIdleTimer(): void {
    const idle = !this.disposed && this.queue.length === 0 && this.slots.every((s) => this.slotIdle(s));
    const used = this.slots.some((s) => s.evals > 0);
    if (idle && used && this.o.idleRecycleMs > 0) {
      if (this.idleTimer == null) {
        this.idleTimer = this.clock.setTimeout(() => {
          this.idleTimer = null;
          if (this.disposed || this.queue.length) return;
          for (const s of [...this.slots]) if (s.evals > 0 && this.slotIdle(s)) this.recycleSlot(s);
        }, this.o.idleRecycleMs);
      }
    } else if (this.idleTimer != null) {
      this.clock.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopWatchdog();
    if (this.idleTimer != null) { this.clock.clearTimeout(this.idleTimer); this.idleTimer = null; }
    const err = abortError();
    const batches = new Set<Batch>(this.queue.map((t) => t.batch));
    for (const s of this.slots) {
      for (const t of s.tasks.values()) batches.add(t.batch);
      if (s.cancelTimer != null) this.clock.clearTimeout(s.cancelTimer);
      try { s.worker.terminate(); } catch { /* ignore */ }
    }
    for (const b of batches) this.settle(b, err);
    this.slots = [];
    this.queue = [];
    this.checkReady();
  }

  // ───────────────────────── submission ─────────────────────────

  private specIdOf(spec: ChallengeSpec): number {
    let id = this.specIds.get(spec);
    if (id == null) { id = this.nextSpecId++; this.specIds.set(spec, id); }
    return id;
  }

  private submit(spec: ChallengeSpec, genomes: Genome[], opts: EvalOptions, group: Group, signal?: AbortSignal, onResult?: ResultListener): Promise<EvalResult[]> {
    if (this.disposed) return Promise.reject(abortError());
    if (this.fatal) return Promise.reject(this.fatal);
    if (signal?.aborted) return Promise.reject(abortError());
    if (genomes.length === 0) return Promise.resolve([]);
    const specId = this.specIdOf(spec);
    const taskOpts: EvalOptions = { ...opts, maxWallMs: opts.maxWallMs ?? this.o.taskTimeoutMs };
    return new Promise<EvalResult[]>((resolve, reject) => {
      const batch: Batch = {
        results: new Array(genomes.length), remaining: genomes.length, settled: false, resolve, reject, cleanup: () => {}, onResult,
      };
      const tasks = genomes.map((genome, index): Task => ({
        id: this.nextTaskId++, batch, index, genome, opts: taskOpts, specId, spec, group, attempts: 0,
      }));
      if (signal) {
        const onAbort = () => this.abortBatch(batch);
        signal.addEventListener('abort', onAbort, { once: true });
        batch.cleanup = () => signal.removeEventListener('abort', onAbort);
      }
      this.queue.push(...tasks);
      this.pump();
    });
  }

  private settle(b: Batch, err?: unknown): void {
    if (b.settled) return;
    b.settled = true;
    b.cleanup();
    if (err) b.reject(err); else b.resolve(b.results);
  }

  private deliver(task: Task, result: EvalResult): void {
    const b = task.batch;
    if (b.settled || b.results[task.index]) return;
    b.results[task.index] = result;
    if (b.onResult) { try { b.onResult(task.index, result); } catch { /* a listener never breaks evaluation */ } }
    if (--b.remaining === 0) this.settle(b);
  }

  /**
   * A task hit the wall-clock safety limit. Retry it on a doubled budget (determinism: the
   * limit is not a scoring rule) or, once retries are exhausted, surface it per policy.
   * Returns true when the task was requeued.
   */
  private onSafetyTimeout(task: Task, result: EvalResult | null): boolean {
    const limit = task.opts.maxWallMs ?? this.o.taskTimeoutMs;
    if (task.attempts < this.o.timeoutRetries && !task.batch.settled) {
      task.attempts++;
      task.opts = { ...task.opts, maxWallMs: limit * 2 };
      this.queue.unshift(task);
      return true;
    }
    this.safetyTimeouts++;
    const attempts = task.attempts + 1;
    if (this.o.safetyTimeoutPolicy === 'fail') {
      this.settle(task.batch, new EvaluationTimeoutError(task.genome.id, attempts, limit));
      this.dropBatch(task.batch);
      return false;
    }
    const label = `Infrastructure: evaluation exceeded the ${Math.round(limit / 1000)} s safety limit (${attempts} attempt${attempts > 1 ? 's' : ''}); not a physics verdict — the device was too slow or overloaded`;
    const flagged = result
      ? { ...result, valid: false, integrity: [...new Set([...result.integrity, 'timeout' as const])] }
      : invalidResult(task.genome, task.spec.id, ['timeout'], { id: 'runtime:hard-timeout', label });
    flagged.score = { ...flagged.score, success: false, fitness: flagged.fitness, disqualified: { id: result ? 'runtime:timeout' : 'runtime:hard-timeout', label } };
    this.deliver(task, flagged);
    return false;
  }

  private abortBatch(batch: Batch): void {
    if (batch.settled) return;
    this.settle(batch, abortError());
    this.dropBatch(batch);
    this.pump();
  }

  /** Remove a settled batch's queued tasks and cancel its running ones. */
  private dropBatch(batch: Batch): void {
    this.queue = this.queue.filter((t) => t.batch !== batch);
    for (const s of this.slots) {
      const ids = [...s.tasks.values()].filter((t) => t.batch === batch).map((t) => t.id);
      if (ids.length) this.cancelOnSlot(s, ids);
    }
  }

  private cancelOnSlot(s: Slot, ids: number[]): void {
    for (const id of ids) s.cancelPending.add(id);
    this.post(s, { type: 'cancel', taskIds: ids });
    if (s.cancelTimer == null) {
      const inc = s.incarnation;
      s.cancelTimer = this.clock.setTimeout(() => {
        s.cancelTimer = null;
        if (s.incarnation !== inc || this.disposed || s.cancelPending.size === 0) return;
        // Stuck in a long step: kill it. Not counted as a crash.
        s.cancelPending.clear();
        for (const t of s.tasks.values()) if (!t.batch.settled) this.queue.unshift(t);
        s.tasks.clear();
        this.respawn(s);
        this.pump();
      }, this.o.cancelGraceMs);
    }
  }

  // ───────────────────────── dispatch ─────────────────────────

  private ensureSlots(): void {
    while (this.slots.length < this.targetSize) {
      this.slots.push(this.spawn(this.slots.length));
    }
  }

  private resize(): void {
    if (this.disposed) return;
    for (const s of this.slots) s.retiring = s.index >= this.targetSize;
    this.reapRetired();
    this.pump();
  }

  private reapRetired(): void {
    const keep: Slot[] = [];
    for (const s of this.slots) {
      if (s.retiring && s.tasks.size === 0 && s.cancelPending.size === 0) {
        try { s.worker.terminate(); } catch { /* ignore */ }
      } else keep.push(s);
    }
    this.slots = keep;
  }

  private spawn(index: number, incarnation = 0): Slot {
    const slot: Slot = {
      index, worker: null as unknown as WorkerLike, incarnation, tasks: new Map(), current: null,
      dispatchedAt: 0, startedAny: false, specs: [], cancelPending: new Set(), cancelTimer: null, retiring: false,
      evals: 0, wasmBytes: 0, recycleWanted: false, warm: false, ready: false,
    };
    this.attach(slot);
    return slot;
  }

  private attach(slot: Slot): void {
    const inc = slot.incarnation;
    const w = this.o.createWorker(slot.index);
    slot.worker = w;
    w.listen(
      (m) => { if (slot.incarnation === inc && !this.disposed) this.onMessage(slot, m as EvalWorkerToMain); },
      (e) => { if (slot.incarnation === inc && !this.disposed) this.onCrash(slot, 'crash', e); },
    );
    this.post(slot, { type: 'throttle', throttle: this.throttle });
    if (this.globalPaused) this.post(slot, { type: 'pause' });
    if (this.warmWanted) this.warmSlot(slot);
  }

  private respawn(slot: Slot): void {
    try { slot.worker.terminate(); } catch { /* ignore */ }
    if (slot.cancelTimer != null) { this.clock.clearTimeout(slot.cancelTimer); slot.cancelTimer = null; }
    slot.incarnation++;
    slot.tasks.clear();
    slot.current = null;
    slot.specs = [];
    slot.startedAny = false;
    slot.cancelPending.clear();
    slot.evals = 0;
    slot.wasmBytes = 0;
    slot.warm = false;
    slot.ready = false;
    if (slot.retiring) { this.reapRetired(); this.checkReady(); return; }
    this.attach(slot);
  }

  private post(s: Slot, m: EvalMainToWorker): void {
    try { s.worker.postMessage(m); } catch (e) { this.onCrash(s, 'crash', e); }
  }

  private applyThrottle(): void {
    this.throttle = throttleFor(this.mode, this.background);
    for (const s of this.slots) this.post(s, { type: 'throttle', throttle: this.throttle });
  }

  private chunkSize(available: number): number {
    const per = Math.ceil(available / (Math.max(1, this.slots.length) * 4));
    return Math.max(1, Math.min(this.o.maxChunk, per));
  }

  private pump(): void {
    if (this.disposed || this.globalPaused || this.fatal) return;
    if (this.queue.length) this.ensureSlots();
    // Drop tasks of settled batches.
    if (this.queue.some((t) => t.batch.settled)) this.queue = this.queue.filter((t) => !t.batch.settled);
    for (const s of this.slots) {
      if (s.retiring || s.tasks.size > 0 || s.cancelPending.size > 0) continue;
      const available = this.queue.reduce((n, t) => n + (t.group.paused ? 0 : 1), 0);
      if (!available) break;
      const size = this.chunkSize(available);
      const chunk: Task[] = [];
      for (let i = 0; i < this.queue.length && chunk.length < size;) {
        if (!this.queue[i].group.paused) chunk.push(this.queue.splice(i, 1)[0]); else i++;
      }
      this.dispatch(s, chunk);
    }
    this.reapRetired();
    this.updateWatchdog();
    this.updateIdleTimer();
  }

  private dispatch(s: Slot, chunk: Task[]): void {
    const needed = [...new Set(chunk.map((t) => t.specId))];
    for (const id of needed) {
      const at = s.specs.indexOf(id);
      if (at >= 0) { s.specs.splice(at, 1); s.specs.push(id); continue; }
      this.post(s, { type: 'spec', specId: id, spec: chunk.find((t) => t.specId === id)!.spec });
      s.specs.push(id);
    }
    while (s.specs.length > this.o.maxSpecsPerWorker) {
      const victim = s.specs.find((id) => !needed.includes(id));
      if (victim == null) break;
      s.specs.splice(s.specs.indexOf(victim), 1);
      this.post(s, { type: 'forget-spec', specId: victim });
    }
    for (const t of chunk) s.tasks.set(t.id, t);
    s.dispatchedAt = this.clock.now();
    this.post(s, { type: 'eval', tasks: chunk.map((t) => ({ taskId: t.id, specId: t.specId, genome: t.genome, opts: t.opts })) });
  }

  // ───────────────────────── worker events ─────────────────────────

  private onMessage(s: Slot, m: EvalWorkerToMain): void {
    switch (m.type) {
      case 'ready':
        s.ready = true;
        if (m.wasmBytes) s.wasmBytes = m.wasmBytes;
        this.checkReady();
        break;
      case 'started':
        s.current = { taskId: m.taskId, start: this.clock.now() };
        s.startedAny = true;
        break;
      case 'result': {
        const t = s.tasks.get(m.taskId);
        if (s.current?.taskId === m.taskId) s.current = null;
        s.ready = true;
        if (m.wasmBytes) s.wasmBytes = m.wasmBytes;
        if (!t) break;
        s.tasks.delete(m.taskId);
        s.evals++;
        this.consecutiveCrashes = 0;
        this.meter.record(this.clock.now(), m.result.simSteps, s.index, m.result.wallMs);
        if (isSafetyTimeout(m.result)) this.onSafetyTimeout(t, m.result);
        else this.deliver(t, m.result);
        if (this.shouldRecycle(s)) this.recycleSlot(s);
        this.pump();
        break;
      }
      case 'cancelled':
        for (const id of m.taskIds) {
          s.cancelPending.delete(id);
          const t = s.tasks.get(id);
          s.tasks.delete(id);
          if (s.current?.taskId === id) s.current = null;
          // A task cancelled for a batch that is still live (shouldn't happen) goes back on the queue.
          if (t && !t.batch.settled) this.queue.unshift(t);
        }
        if (s.cancelPending.size === 0 && s.cancelTimer != null) { this.clock.clearTimeout(s.cancelTimer); s.cancelTimer = null; }
        if (this.shouldRecycle(s)) this.recycleSlot(s);
        this.pump();
        break;
      case 'fatal': this.failAll(new Error(`Evaluation worker failed: ${m.message}`)); break;
    }
  }

  private onCrash(s: Slot, kind: 'crash' | 'timeout' | 'stuck', err?: unknown): void {
    if (this.disposed || !this.slots.includes(s)) return;
    this.crashes++;
    const cur = s.current ? s.tasks.get(s.current.taskId) : undefined;
    const rest = [...s.tasks.values()].filter((t) => t !== cur && !t.batch.settled);
    if (cur) {
      this.consecutiveCrashes = 0;
      const msg = err instanceof Error ? err.message : err != null ? String(err) : '';
      if (kind === 'timeout') {
        // Requeued (retry on a fresh worker) or surfaced per policy; never a silent fitness value.
        s.tasks.delete(cur.id);
        this.onSafetyTimeout(cur, null);
      } else {
        this.deliver(cur, invalidResult(cur.genome, cur.spec.id, ['invalid-genome'], { id: 'runtime:worker-crash', label: `Evaluation worker crashed${msg ? `: ${msg}` : ''}` }));
      }
    } else {
      this.consecutiveCrashes++;
    }
    this.queue.unshift(...rest);
    this.respawn(s);
    if (this.consecutiveCrashes >= this.o.maxConsecutiveCrashes) {
      this.failAll(new Error(`Evaluation workers keep crashing${err instanceof Error ? `: ${err.message}` : ''}`));
      return;
    }
    this.pump();
  }

  private failAll(err: Error): void {
    this.fatal = err;
    const batches = new Set<Batch>(this.queue.map((t) => t.batch));
    for (const s of this.slots) for (const t of s.tasks.values()) batches.add(t.batch);
    this.queue = [];
    for (const s of this.slots) { s.tasks.clear(); s.current = null; }
    for (const b of batches) this.settle(b, err);
    this.stopWatchdog();
    this.checkReady();
  }

  // ───────────────────────── watchdog ─────────────────────────

  private updateWatchdog(): void {
    const busy = this.slots.some((s) => s.tasks.size > 0);
    if (busy && this.watchdog == null && !this.disposed) {
      this.watchdog = this.clock.setTimeout(() => { this.watchdog = null; this.checkStuck(); this.updateWatchdog(); }, this.o.watchdogMs);
    } else if (!busy) this.stopWatchdog();
  }

  private stopWatchdog(): void {
    if (this.watchdog != null) { this.clock.clearTimeout(this.watchdog); this.watchdog = null; }
  }

  private checkStuck(): void {
    if (this.globalPaused || this.disposed) return;
    const now = this.clock.now();
    for (const s of [...this.slots]) {
      if (s.cancelPending.size) continue; // handled by the cancel timer
      if (s.current) {
        const t = s.tasks.get(s.current.taskId);
        // maxWallMs is busy time in the worker; under a throttle duty cycle (battery / hidden tab)
        // the same work takes (slice + sleep) / slice longer in real time.
        const duty = (this.throttle.sliceMs + this.throttle.sleepMs) / Math.max(1, this.throttle.sliceMs);
        const limit = (t?.opts.maxWallMs ?? this.o.taskTimeoutMs) * duty * 1.25 + this.o.hardTimeoutGraceMs;
        if (now - s.current.start > limit) this.onCrash(s, 'timeout');
      } else if (s.tasks.size && !s.startedAny && now - s.dispatchedAt > this.o.startTimeoutMs) {
        this.onCrash(s, 'stuck', new Error('worker did not start'));
      }
    }
  }
}
