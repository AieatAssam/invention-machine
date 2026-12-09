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
 * - Per-task wall limit: soft (maxWallMs, worker reports 'timeout') and hard
 *   (watchdog terminates the worker, the task becomes invalid/'timeout').
 * - Crash recovery: the task that was running becomes invalid, the rest of the
 *   worker's chunk is requeued, the worker is respawned.
 */
import type { ChallengeSpec, EvalOptions, EvalResult, Genome } from '../core';
import { type BoundEvaluator, type EvalBackend, ThroughputMeter, type ThroughputStats } from './backend';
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
}

interface Group { paused: boolean }

interface Batch {
  results: EvalResult[];
  remaining: number;
  settled: boolean;
  resolve: (r: EvalResult[]) => void;
  reject: (e: unknown) => void;
  cleanup: () => void;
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

  constructor(options: WorkerPoolOptions) {
    this.o = {
      taskTimeoutMs: 60_000, hardTimeoutGraceMs: 3_000, cancelGraceMs: 300, startTimeoutMs: 30_000, maxChunk: 4,
      maxConsecutiveCrashes: 5, maxSpecsPerWorker: 8, watchdogMs: 200, clock: realClock, windowMs: 5_000,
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

  evaluate(spec: ChallengeSpec, genomes: Genome[], opts: EvalOptions, signal?: AbortSignal): Promise<EvalResult[]> {
    return this.submit(spec, genomes, opts, DEFAULT_GROUP, signal);
  }

  bind(spec: ChallengeSpec, opts: EvalOptions): BoundEvaluator {
    const group: Group = { paused: false };
    const pool = this as WorkerPool;
    return {
      evaluate: (genomes, signal) => pool.submit(spec, genomes, opts, group, signal),
      evaluateWith: (genomes, overrides, signal) => pool.submit(spec, genomes, { ...opts, ...overrides }, group, signal),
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
    return this.meter.snapshot(this.clock.now(), Math.max(this.slots.length, 1), {
      queued: this.queue.length, inFlight, crashes: this.crashes, since: this.createdAt,
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopWatchdog();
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
  }

  // ───────────────────────── submission ─────────────────────────

  private specIdOf(spec: ChallengeSpec): number {
    let id = this.specIds.get(spec);
    if (id == null) { id = this.nextSpecId++; this.specIds.set(spec, id); }
    return id;
  }

  private submit(spec: ChallengeSpec, genomes: Genome[], opts: EvalOptions, group: Group, signal?: AbortSignal): Promise<EvalResult[]> {
    if (this.disposed) return Promise.reject(abortError());
    if (this.fatal) return Promise.reject(this.fatal);
    if (signal?.aborted) return Promise.reject(abortError());
    if (genomes.length === 0) return Promise.resolve([]);
    const specId = this.specIdOf(spec);
    const taskOpts: EvalOptions = { ...opts, maxWallMs: opts.maxWallMs ?? this.o.taskTimeoutMs };
    return new Promise<EvalResult[]>((resolve, reject) => {
      const batch: Batch = {
        results: new Array(genomes.length), remaining: genomes.length, settled: false, resolve, reject, cleanup: () => {},
      };
      const tasks = genomes.map((genome, index): Task => ({
        id: this.nextTaskId++, batch, index, genome, opts: taskOpts, specId, spec, group,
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
    if (--b.remaining === 0) this.settle(b);
  }

  private abortBatch(batch: Batch): void {
    if (batch.settled) return;
    this.settle(batch, abortError());
    this.queue = this.queue.filter((t) => t.batch !== batch);
    for (const s of this.slots) {
      const ids = [...s.tasks.values()].filter((t) => t.batch === batch).map((t) => t.id);
      if (ids.length) this.cancelOnSlot(s, ids);
    }
    this.pump();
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
    while (this.slots.length < this.targetSize) this.slots.push(this.spawn(this.slots.length));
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
    if (slot.retiring) { this.reapRetired(); return; }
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
      case 'ready': break;
      case 'started':
        s.current = { taskId: m.taskId, start: this.clock.now() };
        s.startedAny = true;
        break;
      case 'result': {
        const t = s.tasks.get(m.taskId);
        if (s.current?.taskId === m.taskId) s.current = null;
        if (!t) break;
        s.tasks.delete(m.taskId);
        this.consecutiveCrashes = 0;
        this.meter.record(this.clock.now(), m.result.simSteps, s.index, m.result.wallMs);
        this.deliver(t, m.result);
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
      const res = kind === 'timeout'
        ? invalidResult(cur.genome, cur.spec.id, ['timeout'], { id: 'runtime:hard-timeout', label: `Evaluation exceeded ${cur.opts.maxWallMs} ms and its worker was restarted` })
        : invalidResult(cur.genome, cur.spec.id, ['invalid-genome'], { id: 'runtime:worker-crash', label: `Evaluation worker crashed${msg ? `: ${msg}` : ''}` });
      this.deliver(cur, res);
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
        const limit = (t?.opts.maxWallMs ?? this.o.taskTimeoutMs) + this.o.hardTimeoutGraceMs;
        if (now - s.current.start > limit) this.onCrash(s, 'timeout');
      } else if (s.tasks.size && !s.startedAny && now - s.dispatchedAt > this.o.startTimeoutMs) {
        this.onCrash(s, 'stuck', new Error('worker did not start'));
      }
    }
  }
}
