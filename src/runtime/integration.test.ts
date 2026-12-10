/**
 * Integration with the real sibling modules.
 *  1. Real evolution engine (src/evolution) + fake physics through the worker
 *     pool and the controller: determinism and checkpoint/resume equivalence.
 *  2. Full real stack (physics + challenge + genome + evolution) on a seed
 *     challenge from src/challenges/seed.
 *
 * L13: if the real modules fail to import, these suites do NOT silently skip — the
 * "integration availability" test fails with the import error. Only an explicit opt-out
 * (IM_ALLOW_MISSING_REAL_STACK=1, for partial checkouts) turns that into a skip.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_EVOLUTION_CONFIG, type ChallengeSpec, type EvolutionConfig, type GenerationReport } from '../core';
import { ExperimentController } from './controller';
import type { RuntimeDeps } from './deps';
import { evaluateGenome } from './evaluate';
import { runHeadless } from './headless';
import { WorkerPool } from './pool';
import { createFakeDeps, fakeSpec } from './testing/fakes';
import { createFarm } from './testing/workers';

type EvolutionModule = typeof import('../evolution');
let evolutionError: unknown = null;
const evolution: EvolutionModule | null = await import('../evolution').catch((e) => { evolutionError = e; return null; });
const allowMissing = typeof process !== 'undefined' && process.env.IM_ALLOW_MISSING_REAL_STACK === '1';

let real: RuntimeDeps | null = null;
let seedChallenge: ChallengeSpec | null = null;
let realError: unknown = null;
try {
  real = (await import('./deps.real')).realRuntimeDeps;
  const mod: Record<string, unknown> = await import('../challenges/seed' as string);
  seedChallenge = findChallenge(mod);
  if (!seedChallenge) throw new Error('no ChallengeSpec export found in src/challenges/seed');
} catch (e) {
  realError = e;
  real = null;
}

function isSpec(v: unknown): v is ChallengeSpec {
  return !!v && typeof v === 'object' && (v as ChallengeSpec).formatVersion === 1 && typeof (v as ChallengeSpec).id === 'string'
    && typeof (v as ChallengeSpec).simulation === 'object';
}
function findChallenge(mod: Record<string, unknown>): ChallengeSpec | null {
  const candidates: ChallengeSpec[] = [];
  const visit = (v: unknown) => {
    if (isSpec(v)) candidates.push(v);
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object' && !ArrayBuffer.isView(v)) Object.values(v).forEach((x) => { if (isSpec(x)) candidates.push(x); });
  };
  Object.values(mod).forEach(visit);
  // Prefer the shortest / easiest one.
  candidates.sort((a, b) => a.difficulty - b.difficulty || a.simulation.duration - b.simulation.duration);
  return candidates[0] ?? null;
}

const fp = (rs: GenerationReport[]) => rs.map((r) => [r.stats.generation, r.stats.best, r.stats.mean, r.population.map((p) => p.genome.id).join(',')]);

describe.skipIf(!evolution)('runtime × real evolution engine (fake physics)', () => {
  const spec = fakeSpec({ duration: 0.2, variations: 2 });
  const config: EvolutionConfig = { ...DEFAULT_EVOLUTION_CONFIG, seed: 11, populationSize: 12, elitism: 2 };
  const deps = (): RuntimeDeps => {
    const d = createFakeDeps();
    const ops = evolution!.evolutionTesting.createToyOps();
    return { ...d, genomeOps: ops, createEngine: evolution!.createEngine };
  };

  async function runController(size: number, gens: number, latencySeed?: number) {
    const d = deps();
    const farm = createFarm(createFakeDeps(), { latencySeed, maxLatency: 3 });
    const pool = new WorkerPool({ createWorker: farm.createWorker, size });
    const c = new ExperimentController({ deps: d, backend: pool, visibility: null, throughputIntervalMs: 0 });
    const reports: GenerationReport[] = [];
    await new Promise<void>((res, rej) => {
      c.on('generation', (r) => { reports.push(r); if (r.stats.generation >= gens) { c.pause(); res(); } });
      c.on('error', (e) => { if (e.phase === 'engine') rej(e.error); });
      c.start(spec, config, { robust: true });
    });
    const cp = c.checkpoint()!;
    await c.stop();
    pool.dispose();
    return { reports, cp, deps: d };
  }

  it('is deterministic across worker counts and matches runHeadless', async () => {
    const a = await runController(1, 3);
    const b = await runController(4, 3, 9);
    expect(fp(b.reports)).toEqual(fp(a.reports));
    const h: GenerationReport[] = [];
    await runHeadless(deps(), spec, config, { generations: 3, robust: true, onReport: (r) => { h.push(r); } });
    expect(fp(h)).toEqual(fp(a.reports));
  });

  it('checkpoint → JSON → resume reproduces the uninterrupted run', async () => {
    const full: GenerationReport[] = [];
    await runHeadless(deps(), spec, config, { generations: 5, robust: true, onReport: (r) => { full.push(r); } });
    const { cp } = await runController(2, 2);
    const json = JSON.parse(JSON.stringify(cp));
    const rest: GenerationReport[] = [];
    await runHeadless(deps(), spec, config, { generations: 3, robust: true, restore: json.engine, onReport: (r) => { rest.push(r); } });
    expect(fp(rest)).toEqual(fp(full.slice(3)));
  });
});

describe.skipIf(!real)('runtime × real physics/challenge/genome/evolution', () => {
  it('runs a tiny real experiment headlessly with finite fitness', async () => {
    const base = seedChallenge!;
    const spec: ChallengeSpec = { ...base, simulation: { ...base.simulation, duration: Math.min(2, base.simulation.duration) } };
    const config: EvolutionConfig = { ...DEFAULT_EVOLUTION_CONFIG, seed: 3, populationSize: 6, elitism: 1, islands: 1 };
    const reports: GenerationReport[] = [];
    const res = await runHeadless(real!, spec, config, { generations: 2, onReport: (r) => { reports.push(r); } });
    expect(reports).toHaveLength(3);
    expect(Number.isFinite(res.best!.result.fitness)).toBe(true);
    for (const r of reports) for (const ind of r.population) {
      expect(Number.isFinite(ind.result.fitness)).toBe(true);
      expect(ind.result.behavior).toHaveLength(8);
    }
    // Robust re-evaluation with a replay of the champion.
    const champ = evaluateGenome(real!, spec, res.best!.genome, { seed: 1, variation: 'all', record: true });
    expect(Number.isFinite(champ.fitness)).toBe(true);
    expect(Number.isFinite(champ.fitnessWorst)).toBe(true);
    if (champ.valid) {
      expect(champ.replay!.frameCount).toBeGreaterThan(0);
      expect(champ.replay!.transforms.length).toBe(champ.replay!.frameCount * champ.replay!.scene.bodies.length * 3);
    }
  }, 120_000);

  it('worker pool (loopback, real physics) is order-deterministic across worker counts', async () => {
    const base = seedChallenge!;
    const spec: ChallengeSpec = { ...base, simulation: { ...base.simulation, duration: Math.min(1, base.simulation.duration) } };
    const { Rng } = await import('../core');
    const rng = new Rng(5);
    const ctx = { build: spec.build, mounts: spec.mounts };
    const gs = Array.from({ length: 6 }, () => real!.genomeOps.random(ctx, rng));
    const run = async (size: number, latencySeed?: number) => {
      const farm = createFarm(real!, { latencySeed, maxLatency: 3, sliceMs: 5 });
      const pool = new WorkerPool({ createWorker: farm.createWorker, size });
      try { return await pool.evaluate(spec, gs, { seed: 2, variation: 'all' }); } finally { pool.dispose(); }
    };
    const a = await run(1);
    const b = await run(3, 4);
    expect(b.map((r) => r.fitness)).toEqual(a.map((r) => r.fitness));
    expect(b.map((r) => r.genomeId)).toEqual(gs.map((g) => g.id));
    for (const r of a) expect(Number.isFinite(r.fitness)).toBe(true);
  }, 120_000);
});

describe('integration availability', () => {
  const why = (e: unknown) => (e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e));
  it.skipIf(allowMissing)('the real evolution engine imports (set IM_ALLOW_MISSING_REAL_STACK=1 to skip deliberately)', () => {
    if (!evolution) throw new Error(`src/evolution failed to import, so the real-engine integration suite would be skipped:\n${why(evolutionError)}`);
  });
  it.skipIf(allowMissing)('the real physics/challenge/genome stack and a seed challenge import (set IM_ALLOW_MISSING_REAL_STACK=1 to skip deliberately)', () => {
    if (!real) throw new Error(`the real stack failed to import, so the real-physics integration suite would be skipped:\n${why(realError)}`);
  });
});
