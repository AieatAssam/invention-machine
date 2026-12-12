import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_EVOLUTION_CONFIG, type EvolutionConfig, type GenerationReport } from '../core';
import type { EvalBackend } from './backend';
import {
  ExperimentController, type ControllerState, type ExperimentCheckpoint, type VisibilitySource,
} from './controller';
import { runHeadless } from './headless';
import { MainThreadBackend } from './mainThread';
import { WorkerPool } from './pool';
import { createFakeDeps, fakeGenome, fakeSpec } from './testing/fakes';
import { createFarm } from './testing/workers';

const spec = fakeSpec({ duration: 0.3, variations: 2 });
const config: EvolutionConfig = { ...DEFAULT_EVOLUTION_CONFIG, seed: 42, populationSize: 10, elitism: 2 };

const cleanup: (() => void)[] = [];
afterEach(() => { for (const c of cleanup.splice(0)) c(); });

function mkPool(size: number, latencySeed?: number): EvalBackend {
  const farm = createFarm(createFakeDeps(), { latencySeed, maxLatency: 3 });
  const pool = new WorkerPool({ createWorker: farm.createWorker, size });
  cleanup.push(() => pool.dispose());
  return pool;
}

function mkController(backend: EvalBackend, extra: Partial<ConstructorParameters<typeof ExperimentController>[0]> = {}) {
  const deps = createFakeDeps();
  const c = new ExperimentController({ deps, backend, visibility: null, throughputIntervalMs: 0, ...extra });
  cleanup.push(() => c.dispose());
  return c;
}

/** Run until generation `n` is reported, then pause. */
function runUntil(c: ExperimentController, n: number): Promise<GenerationReport[]> {
  const reports: GenerationReport[] = [];
  return new Promise((resolve, reject) => {
    const off = c.on('generation', (r) => {
      reports.push(r);
      if (r.stats.generation >= n) { off(); offErr(); c.pause(); resolve(reports); }
    });
    const offErr = c.on('error', (e) => { if (e.phase === 'engine') reject(e.error); });
  });
}

const fingerprint = (reports: GenerationReport[]) =>
  reports.map((r) => ({ g: r.stats.generation, best: r.stats.best, mean: r.stats.mean, ids: r.population.map((p) => p.genome.id) }));

describe('ExperimentController', () => {
  it('streams every candidate of a generation before its report, with progress counts (M5)', async () => {
    const c = mkController(mkPool(3, 7));
    const events: { generation: number; done: number; total: number; genomeId: string; index: number }[] = [];
    const reportAt: number[] = [];
    c.on('candidate', (e) => { events.push({ generation: e.generation, done: e.done, total: e.total, genomeId: e.genome.id, index: e.index }); expect(e.result.genomeId).toBe(e.genome.id); });
    c.on('generation', () => { reportAt.push(events.length); });
    c.start(spec, config, { perfMode: 'balanced' });
    const reports = await runUntil(c, 2);
    const gen0 = events.filter((e) => e.generation === 0);
    expect(gen0.length).toBeGreaterThanOrEqual(config.populationSize);
    expect(gen0.map((e) => e.done)).toEqual(gen0.map((_, i) => i + 1));
    expect(reportAt[0]).toBe(gen0.length); // all of gen 0 streamed before its report
    for (const r of reports) {
      const ids = new Set(events.filter((e) => e.generation === r.stats.generation).map((e) => e.genomeId));
      expect(ids.size).toBeGreaterThan(0);
    }
    expect(new Set(events.map((e) => e.generation))).toEqual(new Set([0, 1, 2]));
  });

  it('reports wall-clock safety timeouts as infrastructure events (not silent fitness values)', async () => {
    const farm = createFarm(createFakeDeps(), { hangOnMode: true });
    const pool = new WorkerPool({ createWorker: farm.createWorker, size: 2, taskTimeoutMs: 20, hardTimeoutGraceMs: 10, watchdogMs: 5, timeoutRetries: 1 });
    cleanup.push(() => pool.dispose());
    const c = mkController(pool);
    const infra: { generation: number; genomeId: string; kind: string }[] = [];
    c.on('infrastructure', (e) => infra.push(e));
    c.start(spec, config, { perfMode: 'balanced', seeds: [fakeGenome(1, 'hangs', 'hang')] });
    await runUntil(c, 0);
    expect(infra).toEqual([{ generation: 0, genomeId: 'hangs', kind: 'safety-timeout', message: expect.stringMatching(/safety limit/) }]);
  });

  it('runs through the lifecycle with typed events', async () => {
    const c = mkController(mkPool(2));
    const states: ControllerState[] = [];
    c.on('state', (s) => states.push(s.state));
    const throughput: number[] = [];
    c.on('throughput', (t) => throughput.push(t.completed));
    c.start(spec, config, { perfMode: 'balanced' });
    expect(c.state).toBe('running');
    const reports = await runUntil(c, 3);
    expect(reports.map((r) => r.stats.generation)).toEqual([0, 1, 2, 3]);
    expect(c.state).toBe('paused');
    expect(throughput.length).toBeGreaterThanOrEqual(4);
    expect(throughput.at(-1)).toBeGreaterThan(0);

    const r4 = await c.stepGeneration();
    expect(r4.stats.generation).toBe(4);
    expect(c.state).toBe('paused');

    c.resume();
    expect(c.state).toBe('running');
    await new Promise<void>((res) => { const off = c.on('generation', () => { off(); res(); }); });
    await c.stop();
    expect(c.state).toBe('stopped');
    expect(states).toEqual(['running', 'paused', 'running', 'stopping', 'stopped']);
    expect(c.lastReport!.stats.generation).toBeGreaterThanOrEqual(5);
  });

  it('stepGeneration rejects unless paused', async () => {
    const c = mkController(mkPool(1));
    await expect(c.stepGeneration()).rejects.toThrow(/paused/);
  });

  it('is deterministic regardless of worker count and completion order', async () => {
    const runs: ReturnType<typeof fingerprint>[] = [];
    for (const backend of [mkPool(1), mkPool(4, 7), mkPool(3, 99), new MainThreadBackend(createFakeDeps(), { sliceMs: 1 })]) {
      const c = mkController(backend);
      c.start(spec, config, { robust: true });
      runs.push(fingerprint(await runUntil(c, 4)));
      await c.stop();
    }
    expect(runs[1]).toEqual(runs[0]);
    expect(runs[2]).toEqual(runs[0]);
    expect(runs[3]).toEqual(runs[0]);
    // …and equal to the headless runner
    const h: GenerationReport[] = [];
    await runHeadless(createFakeDeps(), spec, config, { generations: 4, robust: true, onReport: (r) => { h.push(r); } });
    expect(fingerprint(h)).toEqual(runs[0]);
  });

  it('pauses at maxGenerations', async () => {
    const c = mkController(mkPool(2));
    const reasons: (string | undefined)[] = [];
    c.on('state', (s) => reasons.push(s.reason));
    c.start(spec, config, { maxGenerations: 2 });
    await new Promise<void>((res) => c.on('state', (s) => { if (s.state === 'paused') res(); }));
    expect(c.lastReport!.stats.generation).toBe(2);
    expect(reasons).toContain('generation-limit');
  });

  it('auto-checkpoints and resumes to an identical trajectory', async () => {
    const saved: ExperimentCheckpoint[] = [];
    const store = { save: async (cp: ExperimentCheckpoint) => { saved.push(structuredClone(cp)); } };

    // Reference: 6 uninterrupted generations.
    const ref = mkController(mkPool(2));
    ref.start(spec, config, {});
    const refReports = await runUntil(ref, 6);

    // Interrupted: checkpoint every 3 generations, crash after 3, resume elsewhere.
    const a = mkController(mkPool(3), { checkpointStore: store, checkpointEveryGenerations: 3, checkpointEverySeconds: 0 });
    let checkpoints = 0;
    a.on('checkpoint', () => checkpoints++);
    a.start(spec, config, { experimentId: 'exp-a' });
    await runUntil(a, 3);
    await a.stop();
    expect(checkpoints).toBeGreaterThanOrEqual(1);
    const cp = saved.filter((s) => s.generation === 3).at(-1)!;
    expect(cp.experimentId).toBe('exp-a');
    expect(cp.engine.generation).toBe(3);
    expect(JSON.parse(JSON.stringify(cp)).engine.generation).toBe(3); // JSON-serialisable

    const b = mkController(mkPool(1, 5));
    b.resume(JSON.parse(JSON.stringify(cp)));
    expect(b.state).toBe('running');
    expect(b.experimentId).toBe('exp-a');
    const after = await runUntil(b, 6);
    expect(fingerprint(after)).toEqual(fingerprint(refReports.slice(4)));
  });

  it('fork() branches from the last completed generation', async () => {
    const c = mkController(mkPool(2));
    c.start(spec, config, { experimentId: 'parent' });
    await runUntil(c, 2);
    const f = c.fork({ mutationStrength: 0.9 });
    cleanup.push(() => f.dispose());
    expect(f.state).toBe('paused');
    expect(f.parentExperimentId).toBe('parent');
    expect(f.forkedAtGeneration).toBe(2);
    expect(f.experimentId).not.toBe('parent');
    expect(f.engineState!.config.mutationStrength).toBe(0.9);
    const r = await f.stepGeneration();
    expect(r.stats.generation).toBe(3);
    // the parent continues independently on the same backend
    const pr = await c.stepGeneration();
    expect(pr.stats.generation).toBe(3);
    expect(r.population.map((p) => p.genome.id)).not.toEqual(pr.population.map((p) => p.genome.id));
    // A fork without overrides follows the parent exactly.
    const same = c.fork();
    cleanup.push(() => same.dispose());
    const [x, y] = [await same.stepGeneration(), await c.stepGeneration()];
    expect(fingerprint([x])).toEqual(fingerprint([y]));
  });

  it('re-evaluates new champions robustly with a replay', async () => {
    const c = mkController(mkPool(2));
    const champs: { result: import('../core').EvalResult; generation: number }[] = [];
    c.on('champion', (e) => champs.push(e));
    c.start(spec, config, { robust: false, seeds: [fakeGenome(3, 'perfect')] });
    await runUntil(c, 1);
    await c.whenChampionIdle();
    expect(champs.length).toBeGreaterThanOrEqual(1);
    const last = champs.at(-1)!;
    expect(last.result.genomeId).toBe('perfect');
    expect(last.result.replay).toBeDefined();
    expect(last.result.fitnessWorst).toBeCloseTo(-0.5); // 2 variations: 0, -0.5
    expect(last.result.fitness).toBeCloseTo(-0.25);
  });

  it('injects seeds and genomes', async () => {
    const c = mkController(mkPool(1));
    c.start(spec, config, { seeds: [fakeGenome(3, 'seeded')] });
    const [r0] = await runUntil(c, 0);
    expect(r0.population.some((p) => p.genome.id === 'seeded')).toBe(true);
    c.inject([fakeGenome(2.9, 'injected')]);
    const r1 = await c.stepGeneration();
    expect(r1.births.some((b) => b.id === 'injected')).toBe(true);
  });

  it('enters the error state when the engine fails', async () => {
    const deps = createFakeDeps();
    deps.createEngine = () => ({
      config, init: async () => { throw new Error('engine exploded'); }, step: async () => { throw new Error('x'); },
      inject() {}, getState: () => { throw new Error('x'); },
    });
    const c = new ExperimentController({ deps, backend: mkPool(1), visibility: null, throughputIntervalMs: 0 });
    const errors: unknown[] = [];
    c.on('error', (e) => errors.push(e.error));
    c.start(spec, config);
    await c.whenStopped();
    expect(c.state).toBe('error');
    expect(String(errors[0])).toMatch(/engine exploded/);
  });

  it('throttles when the tab is hidden', async () => {
    const calls: boolean[] = [];
    const backend = mkPool(1);
    const orig = backend.setBackground.bind(backend);
    backend.setBackground = (h: boolean) => { calls.push(h); orig(h); };
    let cb: ((h: boolean) => void) | null = null;
    const vis: VisibilitySource = { hidden: false, subscribe: (f) => { cb = f; return () => { cb = null; }; } };
    const c = mkController(backend, { visibility: vis });
    c.start(spec, config, {});
    cb!(true);
    cb!(false);
    expect(calls).toEqual([false, true, false]);
    await c.stop();
    expect(cb).toBeNull();
  });

  it('stop() aborts an in-flight generation promptly and saves a final checkpoint', async () => {
    const saved: ExperimentCheckpoint[] = [];
    const c = mkController(mkPool(1, 1), { checkpointStore: { save: async (cp) => { saved.push(cp); } }, checkpointEveryGenerations: 0, checkpointEverySeconds: 0 });
    c.start(spec, { ...config, populationSize: 30 }, {});
    await new Promise<void>((res) => { const off = c.on('generation', () => { off(); res(); }); });
    await c.stop();
    expect(c.state).toBe('stopped');
    expect(saved.length).toBe(1);
  });
});

describe('runHeadless', () => {
  it('runs a tiny experiment on the main thread', async () => {
    const reports: GenerationReport[] = [];
    const res = await runHeadless(createFakeDeps(), spec, config, { generations: 3, onReport: (r) => { reports.push(r); } });
    expect(reports).toHaveLength(4);
    expect(res.generations).toBe(3);
    expect(res.evaluations).toBe(40);
    expect(Number.isFinite(res.best!.result.fitness)).toBe(true);
    expect(res.aborted).toBe(false);
  });

  it('honours abort', async () => {
    const ac = new AbortController();
    const res = await runHeadless(createFakeDeps(), spec, config, { generations: 50, signal: ac.signal, onReport: (r) => { if (r.stats.generation === 2) ac.abort(); } });
    expect(res.aborted).toBe(true);
    expect(res.generations).toBe(2);
  });
});

describe('ExperimentController — staged robust evaluation (2026-12-12)', () => {
  const rspec = fakeSpec({ duration: 0.3, variations: 4 });
  const rconfig: EvolutionConfig = { ...DEFAULT_EVOLUTION_CONFIG, seed: 9, populationSize: 12, elitism: 3 };

  async function robustRun(robustStaging: boolean | undefined, gens = 4) {
    const deps = { ...createFakeDeps() };
    const { createEngine } = await import('../evolution');
    deps.createEngine = (cfg, ops, ctx, ev, restore) => createEngine(cfg, ops, ctx, ev, restore);
    const backend = new MainThreadBackend(deps, { sliceMs: Infinity });
    cleanup.push(() => backend.dispose());
    const c = new ExperimentController({ deps, backend, visibility: null, throughputIntervalMs: 0 });
    cleanup.push(() => c.dispose());
    const champs: { result: import('../core').EvalResult; individual: import('../core').Individual }[] = [];
    c.on('champion', (e) => champs.push(e));
    const before = deps.counters.created;
    c.start(rspec, rconfig, { perfMode: 'balanced', robust: true, robustStaging });
    const reports = await runUntil(c, gens);
    const sims = deps.counters.created - before;
    // champion re-checks share the (now paused) binding: let them finish
    c.resume(); await c.whenChampionIdle(); c.pause();
    return { reports, champs, sims, c };
  }

  it('is on by default in robust mode, simulates fewer variations and stays deterministic', async () => {
    const a = await robustRun(undefined), b = await robustRun(undefined), full = await robustRun(false);
    expect(a.c.options?.robustStaging).toBe(true);
    expect(fingerprint(a.reports)).toEqual(fingerprint(b.reports));
    expect(a.sims).toBeLessThan(full.sims * 0.75);
    const partial = (r: GenerationReport) => r.population.filter((p) => p.result.score.metrics['robust:partial']).length;
    expect(a.reports.some((r) => partial(r) > 0)).toBe(true);
    expect(full.reports.every((r) => partial(r) === 0)).toBe(true);
    // the best of every staged generation is fully evaluated (never a nominal-only score)
    for (const r of a.reports) expect(r.best.result.score.metrics['robust:partial']).toBeUndefined();
  });

  it('champion checks of a robust run reuse the all-variation result and attach the nominal replay', async () => {
    const { champs } = await robustRun(true, 3);
    expect(champs.length).toBeGreaterThan(0);
    for (const ch of champs) {
      expect(ch.result.fitness).toBe(ch.individual.result.fitness);
      expect(ch.result.score.metrics['robust:variations']).toBe(4);
      expect(ch.result.replay).toBeDefined();
      expect(ch.result.replay!.variationIndex).toBe(0);
    }
  });
});
