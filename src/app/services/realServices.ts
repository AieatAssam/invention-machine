/**
 * REAL LabServices implementation — the engine behind the UI.
 *
 *  - Challenges: the built-in library (src/challenges ALL_CHALLENGES) + the user's
 *    custom challenges from IndexedDB (src/persist), validated.
 *  - Experiments: src/runtime ExperimentController on the default evaluation backend
 *    (module-worker pool; time-sliced main-thread fallback). The main thread only runs
 *    the engine's bookkeeping — physics never runs here (see `mainThreadDeps`).
 *  - Population previews: recorded for free during evolution (a low-rate replay is
 *    requested with every evaluation and stripped before results reach the engine),
 *    so the population grid costs no extra simulation.
 *  - Interactive requests (replays, one-off evaluations, previews of genomes never
 *    seen in a generation) go to a separate 1-worker pool so they never queue behind
 *    a generation.
 *  - Live sessions: one shared runtime LiveSimulation (one live worker).
 *  - Comparison: src/evolution compareAlgorithms with per-run evaluators bound to the pool.
 *  - Champions: replays of robust champion re-checks are cached for the featured
 *    viewport and the latest champion of each experiment is auto-saved to the gallery.
 */
import {
  DEFAULT_EVOLUTION_CONFIG, DISQUALIFIED_FITNESS, hashString,
  type AlgorithmId, type ChallengeSpec, type EngineState, type EvalOptions, type EvalResult, type Evaluator,
  type Frame, type GenerationStats, type Genome, type Replay, type ScoreBreakdown,
} from '@/core';
import { ALL_CHALLENGES } from '@/challenges';
import { createObjectiveTracker, resolveChallenge, validateChallenge } from '@/challenge';
import { genomeOps } from '@/genome';
import { compareAlgorithms, createEngine } from '@/evolution';
import {
  ExperimentController, createDefaultBackend, createDefaultLiveSimulation, defaultEvalSeed, emptyPhysical,
  genomeContextFor, isAbortError, detectHardware, poolSizeFor, WorkerPool, createEvalWorker, supportsModuleWorkers,
  type BoundEvaluator, type ControllerState, type EvalBackend, type ExperimentCheckpoint, type LiveSimulation,
  type LiveStatus, type ResultListener, type RuntimeDeps, type ThroughputStats,
} from '@/runtime';
import { createFrame, sampleReplay } from '@/viz';
import { vizMiniRenderer } from './vizRenderers';
import { ReplayCache, replayBudgetBytes } from './replayCache';
import { getDb } from '../state/persistence';
import type {
  ChampionEvent, ComparisonHandle, ComparisonProgress, ComparisonRun, ComparisonSetup, ExperimentControl,
  ExperimentEvent, ExperimentSetup, LabServices, LiveSession, PerfMode, PlaybackOptions, RunStatus, Throughput,
} from './LabServices';

// ───────────────────────────── helpers ─────────────────────────────

/** Population-preview playback rate (the grid advances one recorded frame per ~125 ms tick). */
const PREVIEW_FPS = 8;
const PREVIEW_CACHE = 600;
const REPLAY_CACHE = 24;

/** A key-prefixed view of the shared byte-budgeted replay cache (one LRU + one byte budget for both kinds). */
function cacheView(cache: ReplayCache, prefix: string, group: string) {
  return {
    get: (k: string) => cache.get(`${prefix}${k}`),
    /** Returns the cached copy (shared scene) — prefer it over the original. */
    set: (k: string, r: Replay) => cache.set(`${prefix}${k}`, r, group),
    deleteWhere: (pred: (k: string) => boolean) => cache.deleteWhere((k) => k.startsWith(prefix) && pred(k.slice(prefix.length))),
  };
}

function previewStride(spec: ChallengeSpec): number {
  const dt = spec.simulation?.timestep || 1 / 120;
  return Math.max(1, Math.round(1 / (PREVIEW_FPS * dt)));
}

/** Engine-side deps for the main thread: everything except physics (which only runs in workers). */
const mainThreadDeps: RuntimeDeps = {
  initPhysics: () => Promise.reject(new Error('physics runs in the evaluation workers')),
  createSimulation: () => { throw new Error('physics runs in the evaluation workers'); },
  createObjectiveTracker,
  resolveChallenge,
  validateGenome: (g, ctx) => genomeOps.validate(g, ctx),
  genomeOps,
  createEngine,
  validateChallenge,
};

function replayKey(genomeId: string, challengeId: string, seed: number, variation: number, difficulty?: string): string {
  return `${challengeId}|${genomeId}|${seed}|${variation}|${difficulty ?? ''}`;
}

/**
 * Wrap a backend so every evaluation the engine requests also records a cheap
 * preview replay; replays are moved into `sink` and stripped from the results
 * (keeps reports, engine state and checkpoints small). Explicit `record`
 * requests (champion re-check) pass through untouched.
 */
function withPreviewCapture(inner: EvalBackend, sink: (spec: ChallengeSpec, r: EvalResult) => void, onSubmit?: (n: number) => void): EvalBackend {
  const strip = (spec: ChallengeSpec, rs: EvalResult[]) => {
    for (const r of rs) {
      if (r.replay) { sink(spec, r); delete r.replay; }
    }
    return rs;
  };
  /** Streamed results: capture the preview as soon as a result lands (the batch is stripped later). */
  const capture = (spec: ChallengeSpec, onResult?: ResultListener): ResultListener => (i, r) => {
    if (r.replay) sink(spec, r);
    onResult?.(i, r);
  };
  return {
    get kind() { return inner.kind; },
    get paused() { return inner.paused; },
    get perfMode() { return inner.perfMode; },
    evaluate: (spec, genomes, opts, signal, onResult) => inner.evaluate(spec, genomes, opts, signal, onResult),
    bind(spec, opts): BoundEvaluator {
      const b = inner.bind(spec, opts);
      const rec: Partial<EvalOptions> = { record: true, recordStride: previewStride(spec) };
      return {
        evaluate: (gs, signal) => { onSubmit?.(gs.length); return b.evaluateWith(gs, rec, signal, capture(spec)).then((rs) => strip(spec, rs)); },
        evaluateWith: (gs, overrides, signal, onResult) => {
          if (overrides.record) return b.evaluateWith(gs, overrides, signal, onResult);
          onSubmit?.(gs.length);
          return b.evaluateWith(gs, { ...rec, ...overrides }, signal, capture(spec, onResult)).then((rs) => strip(spec, rs));
        },
        pause: () => b.pause(),
        resume: () => b.resume(),
        get paused() { return b.paused; },
      };
    },
    pause: () => inner.pause(),
    resume: () => inner.resume(),
    setPerfMode: (m) => inner.setPerfMode(m),
    setBackground: (h) => inner.setBackground(h),
    stats: () => inner.stats(),
    warmUp: inner.warmUp ? () => inner.warmUp!() : undefined,
    recycle: inner.recycle ? () => inner.recycle!() : undefined,
    dispose: () => inner.dispose(),
  };
}

function emptyScore(label: string): ScoreBreakdown {
  return { fitness: DISQUALIFIED_FITNESS, objectives: {}, normalized: {}, metrics: {}, penalties: {}, success: false, disqualified: { id: 'live:none', label } };
}

const STATS_ZERO: Omit<GenerationStats, 'generation' | 'evaluations' | 'best' | 'bestEver'> = {
  mean: 0, median: 0, worst: 0, std: 0, validFraction: 0, successFraction: 0, genotypicDiversity: 0, behavioralDiversity: 0,
  speciesCount: 0, archiveSize: 0, coverage: 0, mutationStrength: 0, stagnation: 0, meanParts: 0, meanJoints: 0,
};

function sumStats(list: ThroughputStats[]): { steps: number; evals: number; workers: number; busy: number } {
  let steps = 0, evals = 0, workers = 0, busy = 0;
  for (const s of list) { steps += s.stepsPerSec; evals += s.evalsPerSec; workers += s.workers; busy += s.utilisation.reduce((a, b) => a + b, 0); }
  return { steps, evals, workers, busy: Math.min(workers, Math.round(busy)) };
}

// ───────────────────────────── factory ─────────────────────────────

export async function createLabServices(): Promise<LabServices> {
  const hardwareConcurrency = Math.max(1, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2);
  const builtIn = new Map<string, ChallengeSpec>();
  for (const c of ALL_CHALLENGES) if (!builtIn.has(c.id)) builtIn.set(c.id, c);

  // Stable spec objects per id (the worker pool sends each spec object once per worker).
  const userSpecs = new Map<string, { updatedAt: number; spec: ChallengeSpec }>();
  async function loadUserChallenges(): Promise<ChallengeSpec[]> {
    const db = await getDb().catch(() => null);
    if (!db) return [];
    // Stored data is untrusted too: persist re-validates every record on read and returns the
    // validator's normalised copy; invalid records are never simulated or rendered.
    const { valid } = await db.listValidChallenges().catch(() => ({ valid: [] as Awaited<ReturnType<typeof db.listValidChallenges>>['valid'] }));
    const out: ChallengeSpec[] = [];
    for (const r of valid) {
      if (builtIn.has(r.id) || r.spec.id !== r.id) continue;
      const cached = userSpecs.get(r.id);
      // keep one stable object per (id, version): the worker pool sends each spec object once per worker
      if (cached && cached.updatedAt === r.updatedAt) { out.push(cached.spec); continue; }
      userSpecs.set(r.id, { updatedAt: r.updatedAt, spec: r.spec });
      out.push(r.spec);
    }
    return out;
  }
  // Unsaved editor drafts registered for testing (validated; take priority over stored versions).
  const drafts = new Map<string, ChallengeSpec>();
  async function getChallenge(id: string): Promise<ChallengeSpec | null> {
    const b = builtIn.get(id);
    if (b) return b;
    const d = drafts.get(id);
    if (d) return d;
    const cached = userSpecs.get(id);
    if (cached) return cached.spec;
    await loadUserChallenges();
    return userSpecs.get(id)?.spec ?? null;
  }
  /** Drop every cached spec / replay / preview of a challenge (after it was edited). */
  function invalidate(id: string) {
    userSpecs.delete(id);
    previews.deleteWhere((k) => k.startsWith(`${id}:`));
    replays.deleteWhere((k) => k.startsWith(`${id}|`));
  }
  async function requireChallenge(id: string): Promise<ChallengeSpec> {
    const s = await getChallenge(id);
    if (!s) throw new Error(`Unknown challenge "${id}"`);
    return s;
  }

  // ── backends ──
  // Previews and full replays share one byte budget (≈96 MiB desktop, less on low-memory/mobile
  // devices) with LRU eviction; identical scenes are stored once (see replayCache.ts, M3).
  const replayCache = new ReplayCache({ maxBytes: replayBudgetBytes(), maxEntries: { preview: PREVIEW_CACHE, replay: REPLAY_CACHE } });
  const previews = cacheView(replayCache, 'p|', 'preview');
  const replays = cacheView(replayCache, 'r|', 'replay');
  const rawBackend = createDefaultBackend('balanced');
  // within-generation progress: genomes submitted by the engine since the generation began vs. completed by the pool
  const genProgress = { index: 0, submitted: 0, base: 0, startedAt: 0, active: false };
  const markGeneration = (index: number) => {
    genProgress.index = index; genProgress.submitted = 0; genProgress.base = rawBackend.stats().completed;
    genProgress.startedAt = performance.now(); genProgress.active = true;
  };
  const evoBackend = withPreviewCapture(rawBackend, (spec, r) => { if (r.replay) previews.set(`${spec.id}:${r.genomeId}`, r.replay); },
    (n) => { if (genProgress.active) genProgress.submitted += n; });
  // Interactive work never waits behind a generation: a dedicated single worker (lazy).
  const interactive: EvalBackend = supportsModuleWorkers()
    ? new WorkerPool({ perfMode: 'balanced', size: 1, createWorker: createEvalWorker })
    : rawBackend;
  // Start the interactive worker (and compile the physics WASM there) when the page is idle, so the
  // first featured replay does not wait for it. The evolution pool warms itself (createDefaultBackend).
  if (interactive !== rawBackend && interactive.warmUp && typeof window !== 'undefined') {
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    const go = () => { void interactive.warmUp?.(); };
    if (ric) ric(go, { timeout: 4000 }); else setTimeout(go, 1500);
  }

  // ── experiment ──
  const listeners = new Set<(e: ExperimentEvent) => void>();
  const championListeners = new Set<(e: ChampionEvent) => void>();
  let status: RunStatus = 'idle';
  let ctl: ExperimentController | null = null;
  let offCtl: (() => void)[] = [];
  let current: { setup: ExperimentSetup; spec: ChallengeSpec; evalSeed: number } | null = null;
  let lastReportAt = 0;
  let generationMs = 0;
  let autoSave: { experimentId: string; inventionId: string | null; timer: ReturnType<typeof setTimeout> | null; pending: ChampionEvent | null } | null = null;

  const emit = (e: ExperimentEvent) => { for (const l of listeners) { try { l(e); } catch (err) { console.error(err); } } };
  const setStatus = (s: RunStatus, message?: string) => { status = s; emit({ type: 'status', status: s, message }); };

  const STATE_MAP: Record<ControllerState, RunStatus> = { idle: 'idle', running: 'running', paused: 'paused', stopping: 'stopping', stopped: 'stopped', error: 'error' };

  function detach() {
    for (const f of offCtl) f();
    offCtl = [];
  }

  function wire(c: ExperimentController) {
    offCtl.push(
      c.on('state', ({ state, reason }) => {
        if (c !== ctl) return;
        if (state === 'paused' && reason === 'generation-limit') { void control.stop(); return; }
        if (state === 'running') lastReportAt = performance.now();
        setStatus(STATE_MAP[state], state === 'error' ? reason : undefined);
      }),
      c.on('generation', (report) => {
        if (c !== ctl) return;
        const now = performance.now();
        if (lastReportAt) generationMs = now - lastReportAt;
        lastReportAt = now;
        markGeneration(report.stats.generation + 1);
        emit({ type: 'report', report });
      }),
      c.on('champion', ({ generation, individual, result }) => {
        if (c !== ctl || !current) return;
        if (result.replay) {
          replays.set(replayKey(individual.genome.id, current.spec.id, current.evalSeed, 0, current.setup.difficulty), result.replay);
        }
        const ev: ChampionEvent = { generation, genome: individual.genome, result, challengeId: current.spec.id, experimentId: current.setup.experimentId };
        for (const l of championListeners) { try { l(ev); } catch (err) { console.error(err); } }
        scheduleAutoSave(ev);
      }),
      c.on('error', ({ phase, error }) => {
        if (phase !== 'engine') console.warn(`[engine] ${phase} error`, error);
      }),
      // stream finished candidates (their preview replay is already captured by withPreviewCapture)
      c.on('candidate', ({ generation, index, done, total, genome, result }) => {
        if (c !== ctl) return;
        const { replay: _r, ...rest } = result;
        emit({ type: 'candidate', generation, index, done, total, genome, result: rest as EvalResult });
      }),
      c.on('infrastructure', (e) => {
        if (c !== ctl) return;
        console.warn(`[engine] ${e.message} (${e.genomeId}, generation ${e.generation})`);
        emit({ type: 'infrastructure', ...e });
      }),
    );
  }

  // ── champion → gallery (latest champion per experiment, replaced as it improves) ──
  function scheduleAutoSave(ev: ChampionEvent) {
    const expId = ev.experimentId;
    if (!expId) return;
    if (!autoSave || autoSave.experimentId !== expId) {
      if (autoSave?.timer) clearTimeout(autoSave.timer);
      autoSave = { experimentId: expId, inventionId: null, timer: null, pending: null };
    }
    const a = autoSave;
    a.pending = ev;
    if (a.timer) return;
    a.timer = setTimeout(() => { a.timer = null; void flushAutoSave(a); }, 15_000);
  }
  async function flushAutoSave(a: NonNullable<typeof autoSave>) {
    const ev = a.pending;
    a.pending = null;
    if (!ev || !ev.result.valid) return;
    try {
      let thumbnail: string | undefined;
      const replay = ev.result.replay;
      if (replay && replay.frameCount > 0 && typeof document !== 'undefined') {
        const frame = createFrame(replay.scene);
        sampleReplay(replay, Math.floor(replay.frameCount * 0.6), frame);
        const canvas = document.createElement('canvas');
        canvas.width = 480; canvas.height = 270;
        vizMiniRenderer.draw(canvas, replay.scene, frame, {});
        thumbnail = canvas.toDataURL('image/png');
      }
      const db = await getDb();
      const spec = await getChallenge(ev.challengeId);
      const { replay: _drop, ...result } = ev.result;
      const rec = await db.saveInvention({
        genome: ev.genome, challengeId: ev.challengeId, result: result as EvalResult, thumbnail,
        name: `${spec?.title ?? ev.challengeId} champion · gen ${ev.generation}`,
        tags: ['champion', 'auto', ...(ev.result.score.success ? ['solved'] : [])], experimentId: ev.experimentId,
      });
      const prev = a.inventionId;
      a.inventionId = rec.id;
      if (prev) await db.inventions.delete(prev).catch(() => undefined);
    } catch (err) {
      console.warn('Could not auto-save the champion', err);
    }
  }

  const control: ExperimentControl = {
    async start(setup) {
      if (ctl && ['running', 'paused', 'stopping'].includes(ctl.state)) await control.stop();
      detach();
      ctl?.dispose();
      ctl = null;
      setStatus('starting');
      let spec: ChallengeSpec;
      try { spec = await requireChallenge(setup.challengeId); } catch (e) { setStatus('error', (e as Error).message); throw e; }
      const c = new ExperimentController({
        deps: mainThreadDeps, backend: evoBackend, championCheck: true, throughputIntervalMs: 0,
      });
      ctl = c;
      generationMs = 0;
      lastReportAt = performance.now();
      markGeneration(setup.resumeFrom ? setup.resumeFrom.generation + 1 : 0);
      wire(c);
      try {
        if (setup.resumeFrom) {
          const engine: EngineState = { ...setup.resumeFrom, config: { ...setup.resumeFrom.config, ...setup.config } };
          const evalSeed = defaultEvalSeed(setup.resumeFrom.config);
          current = { setup, spec, evalSeed };
          const cp: ExperimentCheckpoint = {
            checkpointFormatVersion: 1, experimentId: setup.experimentId ?? `exp-${spec.id}-${Date.now().toString(36)}`, challenge: spec,
            options: { robust: setup.robust, difficulty: setup.difficulty, evalSeed, perfMode: setup.perfMode, maxGenerations: setup.maxGenerations },
            engine, generation: engine.generation, savedAt: Date.now(),
          };
          c.resume(cp);
        } else {
          const evalSeed = defaultEvalSeed(setup.config);
          current = { setup, spec, evalSeed };
          c.start(spec, setup.config, {
            seeds: setup.seeds, robust: setup.robust, perfMode: setup.perfMode, difficulty: setup.difficulty,
            maxGenerations: setup.maxGenerations, evalSeed, experimentId: setup.experimentId,
          });
        }
      } catch (e) {
        setStatus('error', e instanceof Error ? e.message : String(e));
        throw e;
      }
    },
    async pause() { ctl?.pause(); },
    async resume() { if (ctl?.state === 'paused') { lastReportAt = performance.now(); ctl.resume(); } },
    async step() {
      if (!ctl || ctl.state !== 'paused') return null;
      try { return await ctl.stepGeneration(); } catch (e) { if (isAbortError(e)) return null; throw e; }
    },
    async stop() {
      const c = ctl;
      if (!c || c.state === 'idle' || c.state === 'stopped') return;
      await c.stop();
      if (autoSave?.pending && autoSave.timer) { clearTimeout(autoSave.timer); autoSave.timer = null; void flushAutoSave(autoSave); }
    },
    snapshot() { return ctl?.engineState ?? null; },
    inject(genomes) { ctl?.inject(genomes); },
    setPerfMode(mode: PerfMode) {
      if (ctl && ctl.state !== 'stopped' && ctl.state !== 'idle') ctl.setPerfMode(mode); else evoBackend.setPerfMode(mode);
    },
    status: () => status,
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
    reset() {
      // WASM linear memory never shrinks: hand the workers' memory back (review M11) and close the live view
      rawBackend.recycle?.();
      if (interactive !== rawBackend) interactive.recycle?.();
      pendingOpen?.reject(new Error('closed: experiment reset'));
      active?.dispose();
      try { live?.dispose(); } catch { /* already gone */ }
      live = null;
    },
  };

  // ── playback helpers ──
  function playbackSeed(opts?: PlaybackOptions): number {
    if (opts?.seed != null) return opts.seed;
    return current?.evalSeed ?? defaultEvalSeed(DEFAULT_EVOLUTION_CONFIG);
  }
  function playbackDifficulty(challengeId: string, opts?: PlaybackOptions): string | undefined {
    if (opts && 'difficulty' in opts) return opts.difficulty;
    return current && current.spec.id === challengeId ? current.setup.difficulty : undefined;
  }

  // Interactive queue: user-facing requests (featured replay, evaluate) go straight to the
  // interactive worker; background previews run one at a time so they never delay them.
  const lowQueue: (() => void)[] = [];
  let lowActive = 0;
  async function evaluateOne(genome: Genome, spec: ChallengeSpec, opts: EvalOptions, priority: 'high' | 'low' = 'high'): Promise<EvalResult> {
    if (priority === 'low') {
      if (lowActive >= 1) await new Promise<void>((r) => lowQueue.push(r));
      lowActive++;
    }
    try {
      const [r] = await interactive.evaluate(spec, [genome], opts);
      return r;
    } finally {
      if (priority === 'low') { lowActive--; lowQueue.shift()?.(); }
    }
  }

  async function recordReplay(genome: Genome, challengeId: string, opts?: PlaybackOptions): Promise<Replay> {
    const spec = await requireChallenge(challengeId);
    const seed = playbackSeed(opts), variation = opts?.variation ?? 0, difficulty = playbackDifficulty(challengeId, opts);
    const key = replayKey(genome.id, challengeId, seed, variation, difficulty);
    const hit = replays.get(key);
    if (hit) return hit;
    const r = await evaluateOne(genome, spec, { seed, variation, difficulty, record: true });
    if (!r.replay) throw new Error(r.score.disqualified?.label ?? 'The simulation produced no replay');
    return replays.set(key, r.replay);
  }

  async function previewReplay(genome: Genome, challengeId: string): Promise<Replay> {
    const key = `${challengeId}:${genome.id}`;
    const hit = previews.get(key);
    if (hit) return hit;
    const spec = await requireChallenge(challengeId);
    const r = await evaluateOne(genome, spec, {
      seed: playbackSeed(), variation: 0, difficulty: playbackDifficulty(challengeId), record: true, recordStride: previewStride(spec),
    }, 'low');
    if (!r.replay) throw new Error(r.score.disqualified?.label ?? 'The simulation produced no replay');
    return previews.set(key, r.replay);
  }

  // ── live sessions: one shared LiveSimulation; the newest session is the active one ──
  let live: LiveSimulation | null = null;
  let active: LiveSessionImpl | null = null;
  let pendingOpen: { reject: (e: Error) => void } | null = null;

  class LiveSessionImpl implements LiveSession {
    scene!: LiveSession['scene'];
    readonly frameCbs = new Set<(f: Frame) => void>();
    readonly endCbs = new Set<(r: EvalResult) => void>();
    readonly stepWaiters: ((f: Frame) => void)[] = [];
    last: Frame | null = null;
    disposed = false;
    constructor(readonly genome: Genome, readonly spec: ChallengeSpec) {}
    private get mine() { return active === this && !this.disposed && live; }
    play(speed: number) { const l = this.mine; if (!l) return; l.setSpeed(speed); l.play(); }
    pause() { const l = this.mine; if (l) l.pause(); }
    step(): Promise<Frame> {
      const l = this.mine;
      if (!l) return Promise.reject(new Error('live session closed'));
      return new Promise<Frame>((resolve) => { this.stepWaiters.push(resolve); l.step(1); });
    }
    setSpeed(speed: number) { const l = this.mine; if (l) l.setSpeed(speed); }
    reset() { const l = this.mine; if (l) l.restart(); }
    seek(time: number) { const l = this.mine; if (l) l.seek(time); }
    onFrame(cb: (f: Frame) => void) {
      this.frameCbs.add(cb);
      if (this.last) { const f = this.last; queueMicrotask(() => { if (this.frameCbs.has(cb)) cb(f); }); }
      return () => { this.frameCbs.delete(cb); };
    }
    onEnd(cb: (r: EvalResult) => void) { this.endCbs.add(cb); return () => { this.endCbs.delete(cb); }; }
    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      if (active === this) { live?.pause(); active = null; }
      this.frameCbs.clear(); this.endCbs.clear(); this.stepWaiters.length = 0;
    }
    deliverFrame(f: Frame) {
      this.last = f;
      for (const cb of this.frameCbs) cb(f);
      for (const w of this.stepWaiters.splice(0)) w(f);
    }
    deliverEnd(score: ScoreBreakdown | null, st: LiveStatus) {
      const s = score ?? emptyScore(st.integrity.length ? 'Rejected by the physics integrity monitor' : 'No score');
      const valid = st.integrity.length === 0 && !st.disqualified;
      const result: EvalResult = {
        genomeId: this.genome.id, challengeId: this.spec.id, valid, integrity: [...st.integrity], score: s,
        fitness: valid ? s.fitness : DISQUALIFIED_FITNESS, fitnessWorst: valid ? s.fitness : DISQUALIFIED_FITNESS,
        physical: emptyPhysical(), behavior: [], simSteps: st.simSteps, simTime: Math.max(0, st.time), wallMs: 0,
      };
      for (const cb of this.endCbs) cb(result);
    }
  }

  function ensureLive(): LiveSimulation {
    if (live) return live;
    const l = createDefaultLiveSimulation();
    l.onFrame((frame) => active?.deliverFrame(frame));
    l.onFinished((score, st) => active?.deliverEnd(score, st));
    l.onError((err) => console.warn('[live]', err.message));
    live = l;
    return l;
  }

  async function openLive(genome: Genome, challengeId: string, opts?: PlaybackOptions): Promise<LiveSession> {
    const spec = await requireChallenge(challengeId);
    const l = ensureLive();
    pendingOpen?.reject(new Error('superseded by a newer live session'));
    if (active) { active.dispose(); }
    const session = new LiveSessionImpl(genome, spec);
    active = session;
    const superseded = new Promise<never>((_, reject) => { pendingOpen = { reject }; });
    const loaded = l.load(spec, genome, { seed: playbackSeed(opts), variationIndex: opts?.variation ?? 0, difficulty: playbackDifficulty(challengeId, opts) });
    try {
      const { scene } = await Promise.race([loaded, superseded]);
      session.scene = scene;
    } finally { pendingOpen = null; }
    return session;
  }

  // ── throughput ──
  const tpListeners = new Set<(t: Throughput) => void>();
  let tpTimer: ReturnType<typeof setInterval> | null = null;
  const throughput = (): Throughput => {
    const all = [rawBackend.stats(), ...(interactive !== rawBackend ? [interactive.stats()] : [])];
    const s = sumStats(all);
    const running = !!ctl && ctl.state === 'running';
    const done = Math.max(0, Math.min(genProgress.submitted, all[0].completed - genProgress.base));
    let safetyTimeouts = 0, recycled = 0, wasmBytes = 0;
    for (const st of all) {
      safetyTimeouts += st.safetyTimeouts ?? 0; recycled += st.recycled ?? 0;
      for (const b of st.wasmBytes ?? []) wasmBytes += b;
    }
    return {
      simStepsPerSec: s.steps, evalsPerSec: s.evals, workers: s.workers, busyWorkers: s.busy,
      perfMode: evoBackend.perfMode, generationMs, safetyTimeouts, recycled, wasmBytes,
      generation: running && genProgress.active ? {
        index: genProgress.index, done, total: genProgress.submitted, startedAt: genProgress.startedAt,
        warmingUp: genProgress.index === 0 && done === 0,
      } : undefined,
    };
  };
  function subscribeThroughput(cb: (t: Throughput) => void) {
    tpListeners.add(cb);
    tpTimer ??= setInterval(() => {
      const t = throughput();
      for (const l of tpListeners) { try { l(t); } catch (err) { console.error(err); } }
    }, 500);
    try { cb(throughput()); } catch (err) { console.error('[throughput]', err); }
    return () => {
      tpListeners.delete(cb);
      if (!tpListeners.size && tpTimer) { clearInterval(tpTimer); tpTimer = null; }
    };
  }

  // ── comparison ──
  function compare(setup: ComparisonSetup, onProgress: (p: ComparisonProgress) => void): ComparisonHandle {
    const abort = new AbortController();
    const runs: ComparisonRun[] = [];
    const seeds = Array.from({ length: Math.max(1, setup.runs) }, (_, i) => setup.config.seed + i);
    for (const a of setup.algorithms) for (const seed of seeds) runs.push({ algorithm: a, seed, history: [], done: false });
    const total = runs.length;
    const progress = (done: boolean): ComparisonProgress => ({ runs, completed: runs.filter((r) => r.done).length, total, done });
    const lastBatch = new Map<string, EvalResult[]>();
    const runKey = (a: AlgorithmId, seed: number) => `${a}|${seed}`;

    const done = (async (): Promise<ComparisonProgress> => {
      try {
        const spec = await requireChallenge(setup.challengeId);
        if (!ctl || ctl.state === 'idle' || ctl.state === 'stopped' || ctl.state === 'error') evoBackend.setPerfMode(setup.perfMode);
        const evalSeed = hashString(`compare:${setup.config.seed}`);
        const nominal = resolveChallenge(spec, { seed: evalSeed, variationIndex: 0 });
        const evalOpts: EvalOptions = { seed: evalSeed, variation: 0 };
        await compareAlgorithms({
          algorithms: setup.algorithms, seeds, generations: setup.generations, config: setup.config,
          ops: genomeOps, ctx: genomeContextFor(nominal), signal: abort.signal,
          makeEvaluator: (algorithm, seed): Evaluator => {
            const b = rawBackend.bind(spec, evalOpts);
            return { evaluate: async (gs, signal) => { const rs = await b.evaluate(gs, signal); lastBatch.set(runKey(algorithm, seed), rs); return rs; } };
          },
          onProgress: (p) => {
            const run = runs.find((r) => r.algorithm === p.algorithm && r.seed === p.seed);
            if (!run) return;
            const rs = lastBatch.get(runKey(p.algorithm, p.seed)) ?? [];
            const valid = rs.filter((r) => r.valid);
            const fits = valid.map((r) => r.fitness);
            const best = fits.length ? Math.max(...fits) : DISQUALIFIED_FITNESS;
            run.history.push({
              ...STATS_ZERO, generation: p.generation, evaluations: p.evaluations, best, bestEver: p.bestEver,
              mean: fits.length ? fits.reduce((a, b) => a + b, 0) / fits.length : 0,
              worst: fits.length ? Math.min(...fits) : 0,
              validFraction: rs.length ? valid.length / rs.length : 0,
              successFraction: rs.length ? rs.filter((r) => r.valid && r.score.success).length / rs.length : 0,
            });
            for (const r of runs) {
              if (r.algorithm === p.algorithm && r.seed === p.seed) r.done = p.generation >= setup.generations;
            }
            onProgress(progress(false));
          },
        });
        for (const r of runs) r.done = true;
      } catch (e) {
        if (!isAbortError(e) && !abort.signal.aborted) console.warn('Comparison failed', e);
      }
      const p = progress(true);
      onProgress(p);
      return p;
    })();
    return { cancel: () => abort.abort(), done };
  }

  // ── pagehide: release workers ──
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', (e) => {
      if ((e as PageTransitionEvent).persisted) return;
      try { live?.dispose(); } catch { /* ignore */ }
    });
  }

  const services: LabServices = {
    kind: 'engine',
    hardwareConcurrency,
    async listChallenges() {
      const user = await loadUserChallenges();
      return [...builtIn.values(), ...user.map((c) => drafts.get(c.id) ?? c), ...[...drafts.values()].filter((d) => !user.some((u) => u.id === d.id))];
    },
    async registerChallenge(spec) {
      const v = validateChallenge(spec);
      // Rejections throw (the editor's ensureChallenge treats a resolved call as success).
      if (!v.ok || !v.spec) throw new Error(`Invalid challenge: ${v.issues.filter((i) => i.severity === 'error').map((i) => `${i.path ? `${i.path}: ` : ''}${i.message}`).slice(0, 3).join('; ')}`);
      if (builtIn.has(v.spec.id)) throw new Error(`“${v.spec.id}” is the id of a built-in challenge, so the engine would run the original. Give your version a new id to test it.`);
      invalidate(v.spec.id);
      drafts.set(v.spec.id, v.spec);
      return { ok: true, issues: [] };
    },
    invalidateChallenge(id) { invalidate(id); drafts.delete(id); },
    async compatibleChallenges(genome) {
      const all = [...builtIn.values(), ...(await loadUserChallenges())];
      const out: string[] = [];
      for (const spec of all) {
        try {
          const ctx = genomeContextFor(resolveChallenge(spec, { seed: 1, variationIndex: 0 }));
          if (!genomeOps.validate(genome, ctx).some((i) => i.severity === 'error')) out.push(spec.id);
        } catch { /* a challenge that cannot be resolved is simply not compatible */ }
      }
      return out;
    },
    workerCounts() {
      const hw = detectHardware();
      return { battery: poolSizeFor('battery', hw), balanced: poolSizeFor('balanced', hw), max: poolSizeFor('max', hw) };
    },
    getChallenge,
    experiment: control,
    recordReplay,
    previewReplay,
    openLive,
    async evaluate(genome, challengeId, opts) {
      const spec = await requireChallenge(challengeId);
      return evaluateOne(genome, spec, {
        seed: opts?.seed ?? playbackSeed(), variation: opts?.variation ?? 0,
        difficulty: opts && 'difficulty' in opts ? opts.difficulty : playbackDifficulty(challengeId),
        ...opts,
      } as EvalOptions);
    },
    subscribeThroughput,
    compare,
    subscribeChampions(cb) { championListeners.add(cb); return () => { championListeners.delete(cb); }; },
  };
  return services;
}

