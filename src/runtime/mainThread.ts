/**
 * Main-thread evaluation backend: used when module workers are unavailable,
 * in Node (tests, CLI scripts) and by runHeadless. Time-sliced: it yields to
 * the event loop every `sliceMs` (and sleeps in battery/background mode) so the
 * UI stays responsive; set `sliceMs: Infinity` for maximum throughput headless.
 */
import type { ChallengeSpec, EvalOptions, EvalResult, Genome } from '../core';
import { type BoundEvaluator, type EvalBackend, type ResultListener, ThroughputMeter, type ThroughputStats } from './backend';
import { type DepsSource, type EvalDeps, loaderFor } from './deps';
import { evaluateGenomeSteps, withResolveCache } from './evaluate';
import { type PerfMode, type Throttle, throttleFor } from './perf';
import { abortError } from './protocol';
import { BusyClock, type Clock, Gate, realClock, sleep, yieldToEventLoop } from './schedule';

export interface MainThreadBackendOptions {
  perfMode?: PerfMode;
  /** Override the slice length (ms). Default: 12 ms (keeps 60 fps UI) unless perf mode is throttled harder. */
  sliceMs?: number;
  clock?: Clock;
  /** Custom yield (tests). */
  yieldFn?: () => Promise<void>;
  windowMs?: number;
  yieldEvery?: number;
}

interface Group { paused: boolean; gate: Gate }

export class MainThreadBackend implements EvalBackend {
  readonly kind = 'main-thread' as const;
  private readonly load: () => Promise<EvalDeps>;
  private deps: EvalDeps | null = null;
  private readonly clock: Clock;
  private mode: PerfMode;
  private background = false;
  private throttle: Throttle;
  private readonly gate = new Gate();
  private chain: Promise<unknown> = Promise.resolve();
  private meter: ThroughputMeter;
  private queued = 0;
  private inFlight = 0;
  private disposed = false;
  private readonly createdAt: number;

  constructor(depsSource: DepsSource<EvalDeps>, private readonly opts: MainThreadBackendOptions = {}) {
    this.load = loaderFor(depsSource);
    this.clock = opts.clock ?? realClock;
    this.mode = opts.perfMode ?? 'balanced';
    this.throttle = this.computeThrottle();
    this.meter = new ThroughputMeter(opts.windowMs ?? 5000);
    this.createdAt = this.clock.now();
  }

  get perfMode(): PerfMode { return this.mode; }
  get paused(): boolean { return !this.gate.isOpen; }

  private computeThrottle(): Throttle {
    const t = throttleFor(this.mode, this.background);
    const slice = this.opts.sliceMs ?? Math.min(12, t.sliceMs);
    return { sliceMs: slice, sleepMs: t.sleepMs };
  }

  setPerfMode(mode: PerfMode): void { this.mode = mode; this.throttle = this.computeThrottle(); }
  setBackground(hidden: boolean): void { this.background = hidden; this.throttle = this.computeThrottle(); }
  pause(): void { this.gate.close(); }
  resume(): void { this.gate.open(); }
  dispose(): void { this.disposed = true; this.gate.open(); }

  stats(): ThroughputStats {
    return this.meter.snapshot(this.clock.now(), 1, { queued: this.queued, inFlight: this.inFlight, crashes: 0, since: this.createdAt });
  }

  evaluate(spec: ChallengeSpec, genomes: Genome[], opts: EvalOptions, signal?: AbortSignal, onResult?: ResultListener): Promise<EvalResult[]> {
    return this.run(spec, genomes, opts, null, signal, onResult);
  }

  /** Load and initialise the physics module now (idle warm-up). Never rejects. */
  warmUp(): Promise<void> {
    return this.ensureDeps().then(() => undefined, () => undefined);
  }

  private async ensureDeps(): Promise<EvalDeps> {
    if (!this.deps) {
      const d = await this.load();
      await d.initPhysics();
      this.deps ??= withResolveCache(d);
    }
    return this.deps;
  }

  bind(spec: ChallengeSpec, opts: EvalOptions): BoundEvaluator {
    const group: Group = { paused: false, gate: new Gate() };
    const self = this as MainThreadBackend;
    return {
      evaluate: (g, s) => self.run(spec, g, opts, group, s),
      evaluateWith: (g, o, s, cb) => self.run(spec, g, { ...opts, ...o }, group, s, cb),
      pause() { group.paused = true; group.gate.close(); },
      resume() { group.paused = false; group.gate.open(); },
      get paused() { return group.paused; },
    };
  }

  private run(spec: ChallengeSpec, genomes: Genome[], opts: EvalOptions, group: Group | null, signal?: AbortSignal, onResult?: ResultListener): Promise<EvalResult[]> {
    if (this.disposed || signal?.aborted) return Promise.reject(abortError());
    this.queued += genomes.length;
    // Batches run one after another (FIFO), each genome time-sliced.
    const p = this.chain.then(() => this.runBatch(spec, genomes, opts, group, signal, onResult));
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async runBatch(
    spec: ChallengeSpec, genomes: Genome[], opts: EvalOptions, group: Group | null, signal?: AbortSignal, onResult?: ResultListener,
  ): Promise<EvalResult[]> {
    let remaining = genomes.length;
    try {
      const deps = await this.ensureDeps();
      const out: EvalResult[] = [];
      const yieldFn = this.opts.yieldFn ?? yieldToEventLoop;
      let sliceStart = this.clock.now();
      const breathe = async () => {
        if (this.throttle.sleepMs > 0 && !this.opts.yieldFn) await sleep(this.throttle.sleepMs, this.clock); else await yieldFn();
        await this.gate.wait();
        if (group) await group.gate.wait();
        sliceStart = this.clock.now();
      };
      for (const genome of genomes) {
        if (this.disposed || signal?.aborted) throw abortError();
        await this.gate.wait();
        if (group) await group.gate.wait();
        this.queued--; remaining--; this.inFlight++;
        // Busy time only: yields, throttle sleeps and pauses never count towards maxWallMs.
        const busy = new BusyClock(this.clock.now);
        const gen = evaluateGenomeSteps(deps, spec, genome, opts, { now: busy.now, yieldEvery: this.opts.yieldEvery });
        let result: EvalResult | null = null;
        try {
          for (;;) {
            const r = busy.run(() => gen.next());
            if (r.done) { result = r.value; break; }
            if (this.clock.now() - sliceStart >= this.throttle.sliceMs) {
              await breathe();
              if (this.disposed || signal?.aborted) { gen.return(undefined as never); throw abortError(); }
            }
          }
        } finally { this.inFlight--; }
        this.meter.record(this.clock.now(), result.simSteps, 0, result.wallMs);
        if (onResult) { try { onResult(out.length, result); } catch { /* listeners never break evaluation */ } }
        out.push(result);
        if (this.clock.now() - sliceStart >= this.throttle.sliceMs) await breathe();
      }
      return out;
    } finally {
      this.queued -= remaining;
    }
  }
}
