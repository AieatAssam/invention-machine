/**
 * ExperimentController: owns the evolution loop for one experiment.
 *
 *  start → running ⇄ paused (stepGeneration while paused) → stopped
 *                      └→ error
 *
 * - Results are order-keyed by the backend, so a run is deterministic given
 *   (challenge, config, seeds, options) regardless of worker count.
 * - When a new best appears the champion is re-evaluated with variation 'all'
 *   + record (robustness check + replay); this never feeds back into the engine.
 * - Auto-checkpoints EngineState every N generations / T seconds through an
 *   injected CheckpointStore; `resume(checkpoint)` recovers, `fork()` branches.
 * - Visibility-aware: hidden tab → backend throttled + delay between generations.
 * - Streams every candidate result of the running generation ('candidate') so the UI can show
 *   and feature finished candidates before the generation completes (M5).
 * - Wall-clock safety timeouts (after the pool's retries) are reported as 'infrastructure'
 *   events: they are device problems, not physics verdicts (see WorkerPool).
 */
import {
  hashString,
  type ChallengeSpec, type EngineState, type EvalOptions, type EvalResult, type EvolutionConfig,
  type Evaluator, type EvolutionEngine, type GenerationReport, type Genome, type Individual,
} from '../core';
import type { BoundEvaluator, EvalBackend, ThroughputStats } from './backend';
import type { RuntimeDeps } from './deps';
import { genomeContextFor } from './context';
import { Emitter } from './emitter';
import { type PerfMode, interGenerationDelayFor } from './perf';
import { isAbortError } from './protocol';
import { type Clock, realClock } from './schedule';
import { PARTIAL_METRIC, evaluateStaged, stagingActive } from './staged';

export type ControllerState = 'idle' | 'running' | 'paused' | 'stopping' | 'stopped' | 'error';

export interface ExperimentOptions {
  /** Evaluate every candidate over all challenge variations (robust mode). */
  robust: boolean;
  difficulty?: string;
  /** Seed for evaluation (variation sampling / event jitter). Default derived from config.seed. */
  evalSeed: number;
  perfMode: PerfMode;
  /** Pause automatically (reason 'generation-limit') once this generation number is reached. */
  maxGenerations?: number;
  /**
   * (added 2026-12-12) Robust mode only: staged evaluation (src/runtime/staged.ts) — every candidate runs the
   * nominal variation, only candidates that can reach the engine's elite run all variations. Default true;
   * false = every candidate runs every variation (the behaviour before 2026-12-12).
   */
  robustStaging?: boolean;
}

export interface ExperimentCheckpoint {
  checkpointFormatVersion: 1;
  experimentId: string;
  parentExperimentId?: string;
  forkedAtGeneration?: number;
  challenge: ChallengeSpec;
  options: ExperimentOptions;
  engine: EngineState;
  generation: number;
  /** Wall-clock ms (metadata only). */
  savedAt: number;
}

/** Minimal persistence seam (implemented by src/persist). */
export interface CheckpointStore {
  save(checkpoint: ExperimentCheckpoint): Promise<void>;
}

export interface VisibilitySource {
  readonly hidden: boolean;
  subscribe(cb: (hidden: boolean) => void): () => void;
}

/** document.visibilityState as a VisibilitySource (null outside browsers). */
export function documentVisibility(): VisibilitySource | null {
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return null;
  return {
    get hidden() { return document.visibilityState === 'hidden'; },
    subscribe(cb) {
      const h = () => cb(document.visibilityState === 'hidden');
      document.addEventListener('visibilitychange', h);
      return () => document.removeEventListener('visibilitychange', h);
    },
  };
}

export interface ControllerEventMap {
  state: { state: ControllerState; previous: ControllerState; reason?: string };
  generation: GenerationReport;
  throughput: ThroughputStats;
  /** Robust re-evaluation (all variations, with replay) of a new best. */
  champion: { generation: number; individual: Individual; result: EvalResult };
  checkpoint: ExperimentCheckpoint;
  error: { phase: 'engine' | 'champion' | 'checkpoint'; error: unknown };
  /**
   * One candidate of the generation being evaluated finished (completion order). `done`/`total`
   * count the evaluations submitted so far in this generation. `result.replay` (if recorded) is
   * present now; keep a reference if needed — backend wrappers may strip it from the batch later.
   */
  candidate: { generation: number; index: number; done: number; total: number; genome: Genome; result: EvalResult };
  /** An evaluation failed for infrastructure reasons (e.g. the wall-clock safety limit even after retries). */
  infrastructure: { generation: number; genomeId: string; kind: 'safety-timeout'; message: string };
}

export interface ControllerOptions {
  deps: RuntimeDeps;
  backend: EvalBackend;
  checkpointStore?: CheckpointStore;
  /** Auto-checkpoint every N generations (default 10; 0 disables). */
  checkpointEveryGenerations?: number;
  /** …or every T seconds (default 60; 0 disables). */
  checkpointEverySeconds?: number;
  /** Default: document visibility in browsers. Pass null to disable. */
  visibility?: VisibilitySource | null;
  clock?: Clock;
  /** Periodic throughput event while running (default 1000 ms; 0 disables the timer). */
  throughputIntervalMs?: number;
  /** Re-evaluate new champions robustly with a replay (default true). */
  championCheck?: boolean;
  /** Wall-clock source for ids / savedAt (default Date.now). */
  wallClock?: () => number;
}

export interface StartOptions {
  seeds?: Genome[];
  robust?: boolean;
  perfMode?: PerfMode;
  difficulty?: string;
  evalSeed?: number;
  maxGenerations?: number;
  experimentId?: string;
  /** See ExperimentOptions.robustStaging (default true). */
  robustStaging?: boolean;
}

let idCounter = 0;

export function defaultEvalSeed(config: EvolutionConfig): number {
  return hashString(`eval:${config.seed}`);
}

export class ExperimentController {
  private readonly events = new Emitter<ControllerEventMap>();
  private readonly clock: Clock;
  private readonly wall: () => number;
  private st: ControllerState = 'idle';
  private engine: EvolutionEngine | null = null;
  private binding: BoundEvaluator | null = null;
  private spec: ChallengeSpec | null = null;
  private opts: ExperimentOptions | null = null;
  private seeds: Genome[] | undefined;
  private initialised = false;
  private abort: AbortController | null = null;
  private loopPromise: Promise<void> | null = null;
  private wakeFn: (() => void) | null = null;
  private stepBudget = 0;
  private stepWaiters: { resolve: (r: GenerationReport) => void; reject: (e: unknown) => void }[] = [];
  private inGeneration = false;
  private lastReportData: GenerationReport | null = null;
  private lastState: EngineState | null = null;
  private lastCheckpointGen = 0;
  private lastCheckpointAt = 0;
  private pendingSave: Promise<void> = Promise.resolve();
  private saving = false;
  private championId: string | null = null;
  private championFitness = -Infinity;
  private championQueued: { generation: number; individual: Individual } | null = null;
  private championRunning: Promise<void> | null = null;
  private throughputTimer: unknown = null;
  private unsubVisibility: (() => void) | null = null;
  private hidden = false;
  private visibility: VisibilitySource | null;
  /** Generation being evaluated (0 = initial population) and its streamed-progress counters. */
  private genIndex = 0;
  private genDone = 0;
  private genTotal = 0;
  experimentId = '';
  parentExperimentId?: string;
  forkedAtGeneration?: number;

  constructor(private readonly o: ControllerOptions) {
    this.clock = o.clock ?? realClock;
    this.wall = o.wallClock ?? Date.now;
    this.visibility = o.visibility === undefined ? documentVisibility() : o.visibility;
  }

  // ───────────────────────── accessors ─────────────────────────

  get state(): ControllerState { return this.st; }
  get challenge(): ChallengeSpec | null { return this.spec; }
  get options(): ExperimentOptions | null { return this.opts; }
  get lastReport(): GenerationReport | null { return this.lastReportData; }
  get backend(): EvalBackend { return this.o.backend; }
  /** Engine state as of the last completed generation. */
  get engineState(): EngineState | null { return this.lastState; }
  on<K extends keyof ControllerEventMap>(type: K, cb: (p: ControllerEventMap[K]) => void): () => void { return this.events.on(type, cb); }
  throughput(): ThroughputStats { return this.o.backend.stats(); }

  private setState(s: ControllerState, reason?: string): void {
    if (s === this.st) return;
    const previous = this.st;
    this.st = s;
    this.events.emit('state', { state: s, previous, reason });
  }

  // ───────────────────────── lifecycle ─────────────────────────

  /** Start a new experiment (runs in the background; listen to events). */
  start(spec: ChallengeSpec, config: EvolutionConfig, opts: StartOptions = {}): void {
    if (this.st !== 'idle' && this.st !== 'stopped' && this.st !== 'error') throw new Error(`cannot start while ${this.st}`);
    const options: ExperimentOptions = {
      robust: !!opts.robust,
      difficulty: opts.difficulty,
      evalSeed: opts.evalSeed ?? defaultEvalSeed(config),
      perfMode: opts.perfMode ?? this.o.backend.perfMode,
      maxGenerations: opts.maxGenerations,
      robustStaging: opts.robustStaging ?? true,
    };
    this.experimentId = opts.experimentId ?? `exp-${spec.id}-${config.seed}-${this.wall().toString(36)}-${(idCounter++).toString(36)}`;
    this.setup(spec, config, options, undefined, opts.seeds);
    this.launch('running');
  }

  /**
   * Without an argument: un-pause. With a checkpoint: recover that experiment
   * (this controller must not be running) and continue running.
   */
  resume(checkpoint?: ExperimentCheckpoint): void {
    if (checkpoint) {
      this.loadCheckpoint(checkpoint);
      this.launch('running');
      return;
    }
    if (this.st !== 'paused') return;
    this.setState('running');
    this.binding?.resume();
    this.startThroughputTimer();
    this.wake();
  }

  /** Load a checkpoint without running (state 'paused'). */
  restore(checkpoint: ExperimentCheckpoint): void {
    this.loadCheckpoint(checkpoint);
    this.launch('paused');
  }

  private loadCheckpoint(checkpoint: ExperimentCheckpoint): void {
    if (this.st === 'running' || this.st === 'paused' || this.st === 'stopping') throw new Error(`cannot restore while ${this.st}`);
    const cp = structuredClone(checkpoint);
    this.experimentId = cp.experimentId;
    this.parentExperimentId = cp.parentExperimentId;
    this.forkedAtGeneration = cp.forkedAtGeneration;
    this.setup(cp.challenge, cp.engine.config, cp.options, cp.engine);
    this.lastCheckpointGen = cp.generation;
  }

  pause(): void {
    if (this.st !== 'running') return;
    this.setState('paused');
    this.binding?.pause();
    this.stopThroughputTimer();
    if (this.lastState) this.saveCheckpoint();
  }

  /** Run exactly one generation while paused. Resolves with its report. */
  stepGeneration(): Promise<GenerationReport> {
    if (this.st !== 'paused') return Promise.reject(new Error(`stepGeneration requires the paused state (is ${this.st})`));
    return new Promise((resolve, reject) => {
      this.stepWaiters.push({ resolve, reject });
      if (this.inGeneration) this.binding?.resume(); // finish the frozen generation
      else { this.stepBudget++; this.wake(); }
    });
  }

  /** Abort the current generation and stop. Saves a final checkpoint. */
  async stop(): Promise<void> {
    if (this.st === 'idle' || this.st === 'stopped') return;
    this.setState('stopping');
    this.abort?.abort();
    this.binding?.resume();
    this.wake();
    await this.loopPromise;
    if (this.lastState) this.saveCheckpoint();
    await this.pendingSave;
    this.teardown();
    this.setState('stopped');
  }

  setPerfMode(mode: PerfMode): void {
    if (this.opts) this.opts.perfMode = mode;
    this.o.backend.setPerfMode(mode);
  }

  /** Inject genomes (e.g. a workshop edit) into the next generation. */
  inject(genomes: Genome[]): void { this.engine?.inject(genomes); }

  /**
   * Branch: a new controller (state 'paused') seeded from this experiment's state
   * as of its last completed generation, optionally with config overrides.
   * Shares the backend and checkpoint store.
   */
  fork(overrides: Partial<EvolutionConfig> = {}, opts: { experimentId?: string } = {}): ExperimentController {
    if (!this.lastState || !this.spec || !this.opts) throw new Error('nothing to fork yet (no completed generation)');
    const engine = structuredClone(this.lastState);
    engine.config = { ...engine.config, ...overrides };
    const child = new ExperimentController({ ...this.o, visibility: this.visibility });
    const cp: ExperimentCheckpoint = {
      checkpointFormatVersion: 1,
      experimentId: opts.experimentId ?? `${this.experimentId}-fork${engine.generation}-${(idCounter++).toString(36)}`,
      parentExperimentId: this.experimentId,
      forkedAtGeneration: engine.generation,
      challenge: this.spec,
      options: { ...this.opts },
      engine,
      generation: engine.generation,
      savedAt: this.wall(),
    };
    child.restore(cp);
    return child;
  }

  /** Snapshot of the last completed generation (null before the first). */
  checkpoint(): ExperimentCheckpoint | null {
    if (!this.lastState || !this.spec || !this.opts) return null;
    return {
      checkpointFormatVersion: 1,
      experimentId: this.experimentId,
      parentExperimentId: this.parentExperimentId,
      forkedAtGeneration: this.forkedAtGeneration,
      challenge: this.spec,
      options: { ...this.opts },
      engine: this.lastState,
      generation: this.lastState.generation,
      savedAt: this.wall(),
    };
  }

  /** Persist the current checkpoint now (no-op without a store). */
  saveCheckpoint(): Promise<void> {
    const store = this.o.checkpointStore;
    const cp = this.checkpoint();
    if (!store || !cp) return Promise.resolve();
    this.lastCheckpointGen = cp.generation;
    this.lastCheckpointAt = this.clock.now();
    this.saving = true;
    this.pendingSave = this.pendingSave
      .then(() => store.save(cp))
      .then(() => this.events.emit('checkpoint', cp))
      .catch((error) => this.events.emit('error', { phase: 'checkpoint', error }))
      .finally(() => { this.saving = false; });
    return this.pendingSave;
  }

  /** Resolves when the background loop has exited (after stop / error). */
  whenStopped(): Promise<void> { return this.loopPromise ?? Promise.resolve(); }

  dispose(): void {
    this.abort?.abort();
    this.teardown();
    this.events.clear();
  }

  // ───────────────────────── internals ─────────────────────────

  private setup(spec: ChallengeSpec, config: EvolutionConfig, options: ExperimentOptions, restore?: EngineState, seeds?: Genome[]): void {
    const { deps, backend } = this.o;
    this.spec = spec;
    this.opts = options;
    this.seeds = seeds;
    backend.setPerfMode(options.perfMode);
    const nominal = deps.resolveChallenge(spec, { seed: options.evalSeed, variationIndex: 0, difficulty: options.difficulty });
    const evalOpts: EvalOptions = { seed: options.evalSeed, variation: options.robust ? 'all' : 0, difficulty: options.difficulty };
    const binding = backend.bind(spec, evalOpts);
    this.binding = binding;
    const variationCount = Math.max(1, Math.floor(nominal.variations?.count ?? 1));
    const staged = options.robust && options.robustStaging !== false && variationCount > 1;
    // The engine's evaluator streams each finished candidate (same options as binding.evaluate).
    const engineEvaluator: Evaluator = {
      evaluate: (genomes, signal, hints) => {
        const generation = this.genIndex;
        this.genTotal += genomes.length;
        const onResult = (index: number, result: EvalResult) => this.onCandidate(generation, genomes[index], index, result);
        if (staged && stagingActive(variationCount, hints)) {
          return evaluateStaged((gs, o, s, cb) => binding.evaluateWith(gs, o, s, cb), genomes, variationCount, hints!, signal, onResult);
        }
        return binding.evaluateWith(genomes, {}, signal, onResult);
      },
    };
    this.engine = deps.createEngine(config, deps.genomeOps, genomeContextFor(nominal), engineEvaluator, restore);
    this.initialised = !!restore;
    this.lastState = restore ?? null;
    this.lastReportData = null;
    this.lastCheckpointGen = restore?.generation ?? 0;
    this.lastCheckpointAt = this.clock.now();
    this.championId = restore?.bestEver?.genome.id ?? null;
    this.championFitness = restore?.bestEver?.result.fitness ?? -Infinity;
    this.stepBudget = 0;
  }

  private launch(initial: 'running' | 'paused'): void {
    this.abort = new AbortController();
    this.hidden = this.visibility?.hidden ?? false;
    this.o.backend.setBackground(this.hidden);
    this.unsubVisibility?.();
    this.unsubVisibility = this.visibility?.subscribe((h) => { this.hidden = h; this.o.backend.setBackground(h); }) ?? null;
    if (initial === 'paused') this.binding?.pause();
    this.setState(initial);
    if (initial === 'running') this.startThroughputTimer();
    this.loopPromise = this.loop(this.abort.signal);
  }

  private teardown(): void {
    this.stopThroughputTimer();
    this.unsubVisibility?.();
    this.unsubVisibility = null;
    this.wakeFn = null;
  }

  private wake(): void { const w = this.wakeFn; this.wakeFn = null; w?.(); }

  private waitWake(): Promise<void> { return new Promise((r) => { this.wakeFn = r; }); }

  private delay(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (ms <= 0) { resolve(); return; }
      const h = this.clock.setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
      const onAbort = () => { this.clock.clearTimeout(h); resolve(); };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private async loop(signal: AbortSignal): Promise<void> {
    const engine = this.engine!;
    try {
      while (!signal.aborted) {
        if (this.st === 'paused') {
          if (this.stepBudget === 0) { await this.waitWake(); continue; }
          this.stepBudget--;
          this.binding!.resume();
        } else if (this.st === 'running') {
          const d = interGenerationDelayFor(this.opts!.perfMode, this.hidden);
          if (d > 0 && this.initialised) await this.delay(d, signal);
          if (signal.aborted) break;
        } else break;

        this.inGeneration = true;
        this.genIndex = this.initialised ? (this.lastState?.generation ?? 0) + 1 : 0;
        this.genDone = 0;
        this.genTotal = 0;
        let report: GenerationReport;
        try {
          report = this.initialised ? await engine.step(signal) : await engine.init(this.seeds, signal);
        } finally { this.inGeneration = false; }
        if (signal.aborted) break;
        this.initialised = true;
        this.onReport(report);
        if (this.st === 'paused') this.binding!.pause();
      }
    } catch (error) {
      if (isAbortError(error) || signal.aborted) return;
      this.rejectStepWaiters(error);
      this.events.emit('error', { phase: 'engine', error });
      this.stopThroughputTimer();
      this.setState('error', error instanceof Error ? error.message : String(error));
    } finally {
      this.rejectStepWaiters(new Error('stopped'));
    }
  }

  private rejectStepWaiters(e: unknown): void {
    for (const w of this.stepWaiters.splice(0)) w.reject(e);
  }

  private onCandidate(generation: number, genome: Genome | undefined, index: number, result: EvalResult): void {
    if (!genome || generation !== this.genIndex || this.abort?.signal.aborted) return;
    this.genDone++;
    this.events.emit('candidate', { generation, index, done: this.genDone, total: this.genTotal, genome, result });
    if (result.integrity.includes('timeout')) {
      this.events.emit('infrastructure', {
        generation, genomeId: genome.id, kind: 'safety-timeout',
        message: result.score.disqualified?.label ?? 'Evaluation exceeded the wall-clock safety limit',
      });
    }
  }

  private onReport(report: GenerationReport): void {
    this.lastReportData = report;
    this.lastState = this.engine!.getState();
    this.events.emit('generation', report);
    this.events.emit('throughput', this.o.backend.stats());
    this.stepWaiters.shift()?.resolve(report);

    this.maybeChampion(report);
    this.maybeCheckpoint();

    const max = this.opts?.maxGenerations;
    if (max != null && report.stats.generation >= max && this.st === 'running') {
      this.setState('paused', 'generation-limit');
      this.binding?.pause();
      this.stopThroughputTimer();
      this.saveCheckpoint();
    }
  }

  private maybeCheckpoint(): void {
    if (!this.o.checkpointStore || !this.lastState || this.saving) return;
    const everyG = this.o.checkpointEveryGenerations ?? 10;
    const everyS = this.o.checkpointEverySeconds ?? 60;
    const gen = this.lastState.generation;
    const dueG = everyG > 0 && gen - this.lastCheckpointGen >= everyG;
    const dueT = everyS > 0 && this.clock.now() - this.lastCheckpointAt >= everyS * 1000;
    if (dueG || dueT) void this.saveCheckpoint();
  }

  private maybeChampion(report: GenerationReport): void {
    if (this.o.championCheck === false) return;
    const best = report.best;
    if (!best || !best.result.valid) return;
    const improved = best.result.fitness > this.championFitness || report.events.includes('new-best');
    if (!improved || best.genome.id === this.championId) return;
    this.championId = best.genome.id;
    this.championFitness = best.result.fitness;
    this.championQueued = { generation: report.stats.generation, individual: best };
    if (!this.championRunning) this.championRunning = this.runChampion();
  }

  private async runChampion(): Promise<void> {
    try {
      while (this.championQueued && this.abort && !this.abort.signal.aborted) {
        const job = this.championQueued;
        this.championQueued = null;
        try {
          const result = await this.championResult(job.individual, this.abort.signal);
          if (result) this.events.emit('champion', { generation: job.generation, individual: job.individual, result });
        } catch (error) {
          if (!isAbortError(error)) this.events.emit('error', { phase: 'champion', error });
        }
      }
    } finally { this.championRunning = null; }
  }

  /**
   * All-variation result of a champion, with the nominal replay. When the run itself evaluates robustly the
   * champion's own result already IS the all-variation result (evaluation is deterministic), so only the nominal
   * variation is re-simulated, to record the replay (2026-12-12; before, every variation was simulated again).
   */
  private async championResult(ind: Individual, signal: AbortSignal): Promise<EvalResult | undefined> {
    const r = ind.result;
    const complete = this.opts?.robust && r.valid && !r.score.disqualified && !r.score.metrics?.[PARTIAL_METRIC]
      && (r.score.metrics?.['robust:variations'] ?? 0) > 1;
    if (complete) {
      const [nominal] = await this.binding!.evaluateWith([ind.genome], { variation: 0, record: true }, signal);
      if (!nominal) return undefined;
      const out: EvalResult = { ...r, simSteps: r.simSteps, wallMs: nominal.wallMs };
      if (nominal.replay) out.replay = nominal.replay;
      return out;
    }
    const [result] = await this.binding!.evaluateWith([ind.genome], { variation: 'all', record: true }, signal);
    return result;
  }

  /** Resolves once any in-flight champion re-evaluation has finished (tests / UI). */
  whenChampionIdle(): Promise<void> { return this.championRunning ?? Promise.resolve(); }

  private startThroughputTimer(): void {
    const ms = this.o.throughputIntervalMs ?? 1000;
    if (ms <= 0 || this.throughputTimer != null) return;
    const tick = () => {
      this.throughputTimer = null;
      if (this.st !== 'running') return;
      this.events.emit('throughput', this.o.backend.stats());
      this.throughputTimer = this.clock.setTimeout(tick, ms);
    };
    this.throughputTimer = this.clock.setTimeout(tick, ms);
  }

  private stopThroughputTimer(): void {
    if (this.throughputTimer != null) { this.clock.clearTimeout(this.throughputTimer); this.throughputTimer = null; }
  }
}
