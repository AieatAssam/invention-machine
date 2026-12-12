import { describe, expect, it } from 'vitest';
import type { EvalOptions, EvalResult, Genome } from '../core';
import { MainThreadBackend } from './mainThread';
import { PARTIAL_METRIC, evaluateStaged, selectFull, stagingActive } from './staged';
import { createFakeDeps, fakeGenome, fakeSpec } from './testing/fakes';

// fake fitness = -(x-3)^2 - 0.5·variation: nominal is the best variation, closer to x = 3 is better
const xs = [0, 1, 2, 2.5, 3, 3.4, 4.5, 6];

function setup(variations = 4) {
  const deps = createFakeDeps();
  const spec = fakeSpec({ variations });
  const backend = new MainThreadBackend(deps, { sliceMs: Infinity });
  const opts: EvalOptions = { seed: 7, variation: 'all' };
  const binding = backend.bind(spec, opts);
  const calls: Partial<EvalOptions>[] = [];
  const ew = (gs: Genome[], o: Partial<EvalOptions>, s?: AbortSignal, cb?: (i: number, r: EvalResult) => void) => {
    calls.push({ ...o, ...{ n: gs.length } as object });
    return binding.evaluateWith(gs, o, s, cb);
  };
  return { deps, spec, backend, binding, ew, calls };
}

describe('staged robust evaluation', () => {
  it('fully evaluated candidates are identical to variation "all"; the rest keep the nominal result, marked partial', async () => {
    const { binding, ew, backend } = setup();
    const genomes = xs.map((x) => fakeGenome(x));
    const all = await binding.evaluate(genomes);
    const nominal = await binding.evaluateWith(genomes, { variation: 0 });
    const gate = nominal[3].fitness; // x = 2.5 and better (x = 3, 3.4)
    const staged = await evaluateStaged(ew, genomes, 4, { fullEvaluationGate: gate });
    for (let i = 0; i < genomes.length; i++) {
      if (nominal[i].fitness >= gate) {
        expect(staged[i].fitness).toBe(all[i].fitness);
        expect(staged[i].fitnessWorst).toBe(all[i].fitnessWorst);
        expect(staged[i].score.success).toBe(all[i].score.success);
        expect(staged[i].score.normalized).toEqual(all[i].score.normalized);
        expect(staged[i].score.metrics[PARTIAL_METRIC]).toBeUndefined();
      } else {
        expect(staged[i].fitness).toBe(nominal[i].fitness);
        expect(staged[i].score.metrics[PARTIAL_METRIC]).toBe(1);
        expect(staged[i].score.success).toBe(false);
        expect(staged[i].fitness).toBeLessThan(gate);
      }
    }
    backend.dispose();
  });

  it('simulates far fewer variations than "all"', async () => {
    const { deps, ew, backend } = setup();
    const genomes = xs.map((x) => fakeGenome(x));
    const before = deps.counters.created;
    await evaluateStaged(ew, genomes, 4, { fullEvaluationTopK: 2 });
    // 8 nominal runs; x = 3 and x = 3.4 run 3 further variations each; their robust means (−0.75, −0.91) fall
    // below the nominal score of x = 2.5 (−0.25), which therefore races in a second round; 9 of 32 runs saved
    expect(deps.counters.created - before).toBe(8 + 3 * 3);
    backend.dispose();
  });

  it('racing: no nominal-only fitness reaches the best fully evaluated fitness (top-k without a gate)', async () => {
    const { ew, backend } = setup(6);
    const genomes = xs.map((x) => fakeGenome(x));
    const out = await evaluateStaged(ew, genomes, 6, { fullEvaluationTopK: 1 });
    const full = out.filter((r) => !r.score.metrics[PARTIAL_METRIC]);
    const part = out.filter((r) => r.score.metrics[PARTIAL_METRIC]);
    expect(full.length).toBeGreaterThan(1); // the robust mean (−1.25 at x = 3) is below other nominal scores → more rounds
    const bestFull = Math.max(...full.map((r) => r.fitness));
    for (const r of part) expect(r.fitness).toBeLessThan(bestFull);
    expect(Math.max(...out.map((r) => r.fitness))).toBe(bestFull);
    backend.dispose();
  });

  it('a failed nominal run is final (as with variation "all") and never simulated further', async () => {
    const { binding, ew, backend, deps } = setup();
    const genomes = [fakeGenome(3, 'bad', 'explode'), fakeGenome(3, 'dq', 'dq'), fakeGenome(2.9, 'ok')];
    const all = await binding.evaluate(genomes);
    const before = deps.counters.created;
    const staged = await evaluateStaged(ew, genomes, 4, { fullEvaluationGate: -1e9 });
    expect(deps.counters.created - before).toBe(3 + 3);
    expect(staged.map((r) => [r.valid, r.fitness, !!r.score.disqualified])).toEqual(all.map((r) => [r.valid, r.fitness, !!r.score.disqualified]));
    backend.dispose();
  });

  it('streams every candidate exactly once, with its final result', async () => {
    const { ew, backend } = setup();
    const genomes = xs.map((x) => fakeGenome(x));
    const seen = new Map<number, EvalResult>();
    const out = await evaluateStaged(ew, genomes, 4, { fullEvaluationTopK: 3 }, undefined, (i, r) => {
      expect(seen.has(i)).toBe(false);
      seen.set(i, r);
    });
    expect(seen.size).toBe(genomes.length);
    out.forEach((r, i) => expect(seen.get(i)!.fitness).toBe(r.fitness));
    backend.dispose();
  });

  it('is deterministic', async () => {
    const a = setup(), b = setup();
    const g = xs.map((x) => fakeGenome(x));
    const ra = await evaluateStaged(a.ew, g, 4, { fullEvaluationGate: -2, fullEvaluationTopK: 1 });
    const rb = await evaluateStaged(b.ew, g, 4, { fullEvaluationGate: -2, fullEvaluationTopK: 1 });
    expect(ra.map((r) => r.fitness)).toEqual(rb.map((r) => r.fitness));
    a.backend.dispose(); b.backend.dispose();
  });

  it('selectFull / stagingActive', () => {
    const r = (f: number, ok = true) => ({ fitness: f, valid: ok, score: { disqualified: null } }) as unknown as EvalResult;
    expect([...selectFull([r(0.1), r(0.5), r(0.3), r(0.9, false)], { fullEvaluationGate: 0.3 })].sort()).toEqual([1, 2]);
    expect([...selectFull([r(0.1), r(0.5), r(0.3)], { fullEvaluationTopK: 1 })]).toEqual([1]);
    expect(stagingActive(4, undefined)).toBe(false);
    expect(stagingActive(1, { fullEvaluationTopK: 2 })).toBe(false);
    expect(stagingActive(4, { fullEvaluationGate: 0.2 })).toBe(true);
  });
});

describe('staged robust evaluation on the real stack', () => {
  it('fully evaluated sprint machines match variation "all" exactly', async () => {
    const { realRuntimeDeps } = await import('./deps.real');
    const { SEED_CHALLENGES } = await import('../challenges/seed/index');
    const { genomeOps } = await import('../genome');
    const { Rng } = await import('../core');
    const { genomeContextFor } = await import('./context');
    const sprint = SEED_CHALLENGES.find((c) => c.id === 'sprint')!;
    const spec = { ...sprint, simulation: { ...sprint.simulation, duration: 3 } };
    const backend = new MainThreadBackend(realRuntimeDeps, { sliceMs: Infinity });
    const binding = backend.bind(spec, { seed: 5, variation: 'all' });
    const ctx = genomeContextFor(realRuntimeDeps.resolveChallenge(spec, { seed: 5, variationIndex: 0 }));
    const rng = new Rng(11);
    const genomes = Array.from({ length: 6 }, () => genomeOps.random(ctx, rng));
    const all = await binding.evaluate(genomes);
    const staged = await evaluateStaged((g, o, s, cb) => binding.evaluateWith(g, o, s, cb), genomes, spec.variations.count, { fullEvaluationGate: -Infinity, fullEvaluationTopK: 6 });
    staged.forEach((r, i) => {
      expect(r.valid).toBe(all[i].valid);
      expect(r.fitness).toBe(all[i].fitness);
      expect(r.fitnessWorst).toBe(all[i].fitnessWorst);
      expect(r.score.success).toBe(all[i].score.success);
      expect(r.score.metrics).toEqual(all[i].score.metrics);
      expect(r.behavior).toEqual(all[i].behavior);
      expect(r.simSteps).toBe(all[i].simSteps);
    });
    backend.dispose();
  }, 120_000);

  it('matches variation "all" when variations move the mounts (genome validated against the nominal context)', async () => {
    // 2026-12-12 regression: on handling-stack (and civil-off-centre-load) a variation changes the genome context;
    // 'all' validates once against the nominal variation, so a variation run alone must do the same
    // (EvalOptions.validateNominal) or valid machines score the failed-variation floor in staged evaluation.
    const { realRuntimeDeps } = await import('./deps.real');
    const { getChallenge } = await import('../challenges/index');
    const { genomeOps } = await import('../genome');
    const { Rng } = await import('../core');
    const { genomeContextFor } = await import('./context');
    const base = getChallenge('handling-stack')!;
    const spec = { ...base, simulation: { ...base.simulation, duration: 2 } };
    const backend = new MainThreadBackend(realRuntimeDeps, { sliceMs: Infinity });
    const binding = backend.bind(spec, { seed: 4054063866, variation: 'all' });
    const ctx = genomeContextFor(realRuntimeDeps.resolveChallenge(spec, { seed: 4054063866, variationIndex: 0 }));
    const rng = new Rng(3);
    const genomes = Array.from({ length: 8 }, () => genomeOps.random(ctx, rng));
    const all = await binding.evaluate(genomes);
    // non-vacuous: validated against variation 1's own context, some of these machines are rejected
    const own = await binding.evaluateWith(genomes, { variation: 1 });
    expect(own.some((r) => r.score.disqualified?.id.startsWith('genome:'))).toBe(true);
    const staged = await evaluateStaged((g, o, s, cb) => binding.evaluateWith(g, o, s, cb), genomes, spec.variations!.count, { fullEvaluationGate: -Infinity, fullEvaluationTopK: 8 });
    staged.forEach((r, i) => {
      expect(r.valid).toBe(all[i].valid);
      expect(r.fitness).toBe(all[i].fitness);
      expect(r.fitnessWorst).toBe(all[i].fitnessWorst);
      expect(r.score.metrics).toEqual(all[i].score.metrics);
    });
    backend.dispose();
  }, 120_000);
});
