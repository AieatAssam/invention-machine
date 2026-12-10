import { describe, expect, it } from 'vitest';
import { ALGORITHM_IDS } from '../core';
import type { AlgorithmId, EvolutionConfig, GenerationReport } from '../core';
import { createEngine, normalizeConfig, isUsable } from './index';
import { createSyntheticEvaluator, createToyOps, TOY_CONTEXT, toyGenome } from './testing';
import type { SyntheticOptions } from './testing';

function setup(cfg: Partial<EvolutionConfig>, ev: Partial<SyntheticOptions> = {}, toy = { minParts: 6, maxParts: 6, fixedTopology: true }) {
  const ops = createToyOps(toy);
  const evaluator = createSyntheticEvaluator({ problem: 'rastrigin', dims: 6, ...ev });
  const config = normalizeConfig({ populationSize: 20, ...cfg });
  return { ops, evaluator, config, engine: createEngine(config, ops, TOY_CONTEXT, evaluator) };
}

async function run(cfg: Partial<EvolutionConfig>, gens: number, ev: Partial<SyntheticOptions> = {}) {
  const s = setup(cfg, ev);
  const reports: GenerationReport[] = [await s.engine.init()];
  for (let g = 0; g < gens; g++) reports.push(await s.engine.step());
  return { ...s, reports };
}

const VARIANTS: Record<string, Partial<EvolutionConfig>> = {
  ga: { algorithm: 'ga', islands: 2, migrationInterval: 2, speciation: true },
  'ga-plain': { algorithm: 'ga', speciation: false, adaptiveMutation: false },
  es: { algorithm: 'es' },
  novelty: { algorithm: 'novelty' },
  'map-elites': { algorithm: 'map-elites', mapElitesDims: [0, 1] },
  nsga2: { algorithm: 'nsga2' },
  random: { algorithm: 'random' },
};

describe('engine: determinism and checkpoint/restore', () => {
  for (const [name, cfg] of Object.entries(VARIANTS)) {
    it(`${name}: same seed → identical run; different seed → different run`, async () => {
      const a = await run(cfg, 6, { problem: name === 'nsga2' ? 'zdt1' : 'rastrigin' });
      const b = await run(cfg, 6, { problem: name === 'nsga2' ? 'zdt1' : 'rastrigin' });
      expect(JSON.stringify(a.reports)).toBe(JSON.stringify(b.reports));
      expect(JSON.stringify(a.engine.getState())).toBe(JSON.stringify(b.engine.getState()));
      const c = await run({ ...cfg, seed: 99 }, 6, { problem: name === 'nsga2' ? 'zdt1' : 'rastrigin' });
      expect(JSON.stringify(c.reports)).not.toBe(JSON.stringify(a.reports));
    });

    it(`${name}: restore-then-step is bit-identical to an uninterrupted run`, async () => {
      const problem = name === 'nsga2' ? 'zdt1' : 'rastrigin';
      const full = await run(cfg, 8, { problem, invalidRate: 0.1 });
      const part = setup(cfg, { problem, invalidRate: 0.1 });
      await part.engine.init();
      for (let g = 0; g < 4; g++) await part.engine.step();
      const saved = JSON.parse(JSON.stringify(part.engine.getState()));
      // a fresh engine (and fresh evaluator/ops instances) restored from the JSON checkpoint
      const ops = createToyOps({ minParts: 6, maxParts: 6, fixedTopology: true });
      const evaluator = createSyntheticEvaluator({ problem, dims: 6, invalidRate: 0.1 });
      const restored = createEngine(part.config, ops, TOY_CONTEXT, evaluator, saved);
      const tail: GenerationReport[] = [];
      for (let g = 0; g < 4; g++) tail.push(await restored.step());
      expect(JSON.stringify(tail)).toBe(JSON.stringify(full.reports.slice(5)));
      expect(JSON.stringify(restored.getState())).toBe(JSON.stringify(full.engine.getState()));
    });
  }

  it('init() on a restored engine is refused; step() on a fresh engine initialises', async () => {
    const s = setup({});
    const r = await s.engine.step();
    expect(r.stats.generation).toBe(0);
    const restored = createEngine(s.config, s.ops, TOY_CONTEXT, s.evaluator, s.engine.getState());
    await expect(restored.init()).rejects.toThrow(/already/);
  });
});

describe('engine: reports', () => {
  for (const algorithm of ALGORITHM_IDS) {
    it(`${algorithm}: fully populated report with batched evaluation`, async () => {
      const { reports, evaluator, config } = await run({ algorithm, mapElitesDims: [0, 1] }, 5, { problem: algorithm === 'nsga2' ? 'zdt1' : 'rastrigin' });
      expect(evaluator.batches.length).toBe(6); // one batch per generation (whole generation at once)
      expect(evaluator.batches[0]).toBe(config.populationSize);
      for (const r of reports) {
        const s = r.stats;
        for (const v of Object.values(s)) expect(Number.isFinite(v)).toBe(true);
        expect(r.population.length).toBeGreaterThan(0);
        expect(r.best).toBeDefined();
        expect(s.bestEver).toBeGreaterThanOrEqual(s.best - 1e-12);
        expect(s.validFraction).toBeGreaterThanOrEqual(0);
        expect(s.genotypicDiversity).toBeGreaterThanOrEqual(0);
        expect(s.meanParts).toBe(6);
        // population sorted best-first
        for (let i = 1; i < r.population.length; i++) expect(r.population[i - 1].result.fitness).toBeGreaterThanOrEqual(r.population[i].result.fitness);
        for (const b of r.births) { expect(b.generation).toBe(s.generation); expect(typeof b.operator).toBe('string'); }
        if (s.generation > 0) expect(r.births.length).toBeGreaterThan(0);
      }
      const last = reports[reports.length - 1];
      expect(last.stats.evaluations).toBe(evaluator.count);
      if (algorithm === 'map-elites') { expect(last.archive.length).toBe(last.stats.archiveSize); expect(last.stats.coverage).toBeGreaterThan(0); }
      if (algorithm === 'nsga2') { expect(last.archive.length).toBeGreaterThan(0); for (const a of last.archive) expect(a.rank).toBe(0); }
      if (algorithm === 'novelty') { expect(last.stats.archiveSize).toBeGreaterThan(0); expect(last.population.every((p) => typeof p.novelty === 'number')).toBe(true); }
      // ids are unique within the population
      const ids = last.population.map((p) => p.genome.id);
      expect(new Set(ids).size).toBe(ids.length);
      // lineage is stamped on genomes
      for (const p of last.population) expect(p.genome.lineage.generation).toBeLessThanOrEqual(last.stats.generation);
    });
  }

  it('uses adaptive operator selection over ops.mutationOperators()', async () => {
    const { reports, engine } = await run({ algorithm: 'ga', adaptiveMutation: true }, 6);
    const ops = new Set(reports.flatMap((r) => r.births.map((b) => b.operator)));
    expect([...ops].some((o) => o.includes('mutate:'))).toBe(true);
    const internal = engine.getState().internal as { aos: { arms: string[]; uses: number[] } };
    expect(internal.aos.arms).toContain('point');
    expect(internal.aos.uses.reduce((a, b) => a + b, 0)).toBeGreaterThan(50);
  });

  it('suppresses duplicates within a generation', async () => {
    const { reports } = await run({ algorithm: 'es', mutationStrength: 0.01, adaptiveMutation: false }, 5);
    for (const r of reports) {
      const keys = r.population.map((p) => JSON.stringify(p.genome.parts));
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe('engine: invalid results', () => {
  for (const algorithm of ALGORITHM_IDS) {
    it(`${algorithm}: invalid / disqualified candidates never become elite or best while valid ones exist`, async () => {
      const { reports } = await run({ algorithm, mapElitesDims: [0, 1] }, 6, { invalidRate: 0.35, disqualifyRate: 0.1, problem: algorithm === 'nsga2' ? 'zdt1' : 'rastrigin' });
      for (const r of reports) {
        expect(isUsable(r.best.result)).toBe(true);
        expect(r.stats.validFraction).toBeLessThan(1);
        expect(isUsable(r.population[0].result)).toBe(true);
        for (const a of r.archive) expect(isUsable(a.result)).toBe(true);
      }
      if (algorithm === 'ga') {
        // elites carried over (not births) must be valid
        const last = reports[reports.length - 1];
        const born = new Set(last.births.map((b) => b.id));
        for (const p of last.population) if (!born.has(p.genome.id)) expect(isUsable(p.result)).toBe(true);
      }
    });
  }

  it('survives a generation where everything is invalid', async () => {
    const { reports } = await run({ algorithm: 'ga' }, 3, { invalidRate: 1 });
    expect(reports[3].stats.validFraction).toBe(0);
    expect(reports[3].population.length).toBe(20);
  });

  it('rejects evaluator result count mismatch and keeps state consistent', async () => {
    const s = setup({});
    await s.engine.init();
    const before = JSON.stringify(s.engine.getState());
    const bad = createEngine(s.config, s.ops, TOY_CONTEXT, { evaluate: async () => [] }, s.engine.getState());
    await expect(bad.step()).rejects.toThrow(/results/);
    expect(JSON.stringify(bad.getState())).toBe(before);
  });
});

describe('engine: inject', () => {
  it('injected genomes enter the next generation', async () => {
    const s = setup({ algorithm: 'ga' }, { problem: 'sphere' });
    await s.engine.init();
    s.engine.inject([toyGenome([0.7, 0.7, 0.7, 0.7, 0.7, 0.7], 'user-edit')]);
    expect((s.engine.getState().internal as { pending: unknown[] }).pending.length).toBe(1);
    const r = await s.engine.step();
    const b = r.births.find((x) => x.operator === 'inject');
    expect(b).toBeDefined();
    expect(b!.parents).toEqual(['user-edit']);
    expect(r.best.genome.id).toBe(b!.id);
    expect(r.stats.bestEver).toBeCloseTo(1);
    const r2 = await s.engine.step();
    expect(r2.population[0].result.fitness).toBeCloseTo(1); // kept as elite
  });

  it('genomes injected before init act as seeds', async () => {
    const s = setup({ algorithm: 'es' }, { problem: 'sphere' });
    s.engine.inject([toyGenome([0.7, 0.7, 0.7, 0.7, 0.7, 0.7], 'seed')]);
    const r = await s.engine.init();
    expect(r.births.filter((b) => b.operator === 'seed').length).toBe(1);
    expect(r.stats.bestEver).toBeCloseTo(1);
  });
});

describe('engine: abort', () => {
  it('rejects with AbortError and leaves state exactly as before; continuing reproduces the uninterrupted run', async () => {
    const reference = setup({ algorithm: 'ga' }, { delayMs: 0 });
    await reference.engine.init();
    await reference.engine.step();
    const refNext = await reference.engine.step();

    const s = setup({ algorithm: 'ga' }, { delayMs: 30 });
    await s.engine.init();
    await s.engine.step();
    const before = JSON.stringify(s.engine.getState());
    const ac = new AbortController();
    const p = s.engine.step(ac.signal);
    expect(JSON.stringify(s.engine.getState())).toBe(before); // checkpoint during flight = last committed state
    setTimeout(() => ac.abort(), 5);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(JSON.stringify(s.engine.getState())).toBe(before);
    const next = await s.engine.step();
    expect(JSON.stringify(next)).toBe(JSON.stringify(refNext));
  });

  it('rejects immediately on an already-aborted signal', async () => {
    const s = setup({});
    const ac = new AbortController();
    ac.abort();
    await expect(s.engine.init(undefined, ac.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(s.evaluator.batches.length).toBe(0);
    await s.engine.init();
  });

  it('refuses concurrent steps', async () => {
    const s = setup({}, { delayMs: 10 });
    await s.engine.init();
    const p = s.engine.step();
    await expect(s.engine.step()).rejects.toThrow(/in progress/);
    await p;
  });
});

describe('engine: stagnation recovery, speciation, islands', () => {
  for (const algorithm of ['ga', 'es', 'novelty', 'map-elites', 'nsga2'] as AlgorithmId[]) {
    it(`${algorithm}: stagnation recovery fires on a flat landscape`, async () => {
      const { reports } = await run({ algorithm, stagnationLimit: 3, mapElitesResolution: 2, mapElitesDims: [6, 7], adaptiveMutation: false, mutationStrength: 0.1 }, 14, { problem: 'flat' });
      const fired = reports.map((r, i) => (r.events.includes('stagnation-recovery') ? i : -1)).filter((i) => i >= 0);
      expect(fired.length).toBeGreaterThanOrEqual(2);
      const after = reports[fired[0] + 1];
      expect(after.births.filter((b) => b.operator === 'immigrant').length).toBeGreaterThan(0);
      expect(after.stats.mutationStrength).toBeGreaterThan(reports[fired[0] - 1].stats.mutationStrength); // hyper-mutation burst
    });
  }

  it('random search never triggers recovery (pure control)', async () => {
    const { reports } = await run({ algorithm: 'random', stagnationLimit: 2 }, 8, { problem: 'flat' });
    expect(reports.some((r) => r.events.includes('stagnation-recovery'))).toBe(false);
  });

  it('adaptive mutation strength decreases on progress and increases on stagnation', async () => {
    const flat = await run({ algorithm: 'ga', stagnationLimit: 100 }, 8, { problem: 'flat' });
    expect(flat.reports[8].stats.mutationStrength).toBeGreaterThan(flat.reports[0].stats.mutationStrength);
    const s = setup({ algorithm: 'ga' }, { problem: 'sphere' });
    await s.engine.init();
    const r = await s.engine.step();
    if (r.events.includes('new-best')) expect(r.stats.mutationStrength).toBeLessThan(s.config.mutationStrength);
  });

  it('speciation maintains multiple species on a multimodal problem', async () => {
    const { reports } = await run({ algorithm: 'ga', speciation: true, populationSize: 40 }, 40, { problem: 'peaks' });
    const counts = reports.slice(10).map((r) => r.stats.speciesCount);
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(2);
    const last = reports[reports.length - 1];
    expect(new Set(last.population.map((p) => p.species)).size).toBeGreaterThanOrEqual(2);
    expect(reports.some((r) => r.events.includes('new-species'))).toBe(true);
  });

  it('island model keeps island sizes and migrates in a ring', async () => {
    const { reports } = await run({ algorithm: 'ga', islands: 4, populationSize: 32, migrationInterval: 3, migrationCount: 2 }, 9);
    const migrations = reports.filter((r) => r.events.includes('migration'));
    expect(migrations.map((r) => r.stats.generation)).toEqual([3, 6, 9]);
    for (const r of reports) {
      const sizes = [0, 1, 2, 3].map((i) => r.population.filter((p) => p.island === i).length);
      expect(sizes).toEqual([8, 8, 8, 8]);
    }
    const m = migrations[0];
    const migrants = m.births.filter((b) => b.operator === 'migration');
    expect(migrants.length).toBe(8);
    // each migrant comes from the previous island in the ring
    const prev = reports[m.stats.generation];
    for (const b of migrants) {
      const dst = prev.population.find((p) => p.genome.id === b.id)!.island!;
      const parent = [...prev.population, ...reports[m.stats.generation - 1].population].find((p) => p.genome.id === b.parents[0]);
      if (parent?.island !== undefined && parent.genome.lineage.operator !== 'migration') expect(dst).toBe((parent.island + 1) % 4);
    }
  });
});

describe('engine: lineage of the composite mutation arm', () => {
  /** Toy ops whose composite mutate stamps a detailed label (as src/genome's mutate does). */
  function labelledOps() {
    const base = createToyOps({ minParts: 6, maxParts: 6, fixedTopology: true });
    let n = 0;
    return {
      ...base,
      mutate(g: Parameters<typeof base.mutate>[0], ctx: Parameters<typeof base.mutate>[1], rng: Parameters<typeof base.mutate>[2], s: number) {
        const m = base.mutate(g, ctx, rng, s);
        return { ...m, id: `lab-${n++}`, lineage: { parents: [g.id], generation: 0, operator: 'mutate:jitter+point' } };
      },
    };
  }

  for (const adaptiveMutation of [false, true]) {
    it(`keeps the genome module's detailed operator label (adaptiveMutation=${adaptiveMutation})`, async () => {
      const ops = labelledOps();
      const engine = createEngine(normalizeConfig({ algorithm: 'ga', populationSize: 20, crossoverRate: 0, adaptiveMutation }), ops, TOY_CONTEXT, createSyntheticEvaluator({ problem: 'sphere', dims: 6 }));
      await engine.init();
      const births = [];
      for (let g = 0; g < 4; g++) births.push(...(await engine.step()).births);
      const labels = births.map((b) => b.operator);
      expect(labels).toContain('mutate:jitter+point');
      expect(labels).not.toContain('mutate');
      for (const b of births) expect(b.operator.startsWith('mutate:') || b.operator === 'random:dedup' || b.operator === 'immigrant').toBe(true);
    });
  }

  it('does not inherit a stale label when the operator module does not restamp lineage', async () => {
    // plain toy ops copy the parent's lineage in mutate(): the engine must not reuse it
    const { reports } = await run({ algorithm: 'ga', adaptiveMutation: false, crossoverRate: 0 }, 4);
    const ops = new Set(reports.slice(1).flatMap((r) => r.births.map((b) => b.operator)));
    expect(ops.has('mutate')).toBe(true);
    expect([...ops].every((o) => o === 'mutate' || o === 'random:dedup' || o === 'immigrant')).toBe(true);
  });
});
