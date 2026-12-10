/**
 * Behavioural tests of the algorithms on synthetic problems. Measured numbers
 * are logged (prefixed "[evolution]") for the docs.
 */
import { describe, expect, it } from 'vitest';
import { ALGORITHM_IDS } from '../core';
import type { AlgorithmId, EvolutionConfig, GenerationReport } from '../core';
import { compareAlgorithms, createEngine, gridCoverage, hypervolume2D, mannWhitneyU, mean, normalizeConfig } from './index';
import { createSyntheticEvaluator, createToyOps, TOY_CONTEXT, ZDT1_TRUE_HYPERVOLUME } from './testing';
import type { SyntheticProblem, ToyOpsOptions } from './testing';

const log = (...a: unknown[]) => console.log('[evolution]', ...a);

async function runOnce(cfg: Partial<EvolutionConfig>, problem: SyntheticProblem, dims: number, gens: number, toy: ToyOpsOptions = { minParts: dims, maxParts: dims, fixedTopology: true }) {
  const ops = createToyOps(toy);
  const evaluator = createSyntheticEvaluator({ problem, dims });
  const engine = createEngine(normalizeConfig(cfg), ops, TOY_CONTEXT, evaluator);
  const reports: GenerationReport[] = [await engine.init()];
  for (let g = 0; g < gens; g++) reports.push(await engine.step());
  return { reports, engine };
}

describe('every algorithm improves over its initial population', () => {
  for (const algorithm of ALGORITHM_IDS) {
    it(algorithm, async () => {
      const problem: SyntheticProblem = algorithm === 'nsga2' ? 'zdt1' : 'rastrigin';
      const gains: number[] = [];
      for (let seed = 1; seed <= 3; seed++) {
        const { reports } = await runOnce({ algorithm, seed, mapElitesDims: [0, 1] }, problem, 6, 30);
        const first = reports[0].stats, last = reports[reports.length - 1].stats;
        expect(last.bestEver).toBeGreaterThan(first.bestEver);
        if (algorithm !== 'novelty' && algorithm !== 'map-elites') expect(last.mean).toBeGreaterThan(first.mean);
        gains.push(last.bestEver - first.bestEver);
      }
      log(`${algorithm}: mean best-ever gain over initial population after 30 gens = ${mean(gains).toFixed(4)}`);
    });
  }

  it('topology evolves: GA grows genomes to the size the objective needs', async () => {
    const { reports } = await runOnce({ algorithm: 'ga', seed: 4 }, 'sphere', 8, 60, { minParts: 2, maxParts: 12, initialParts: [2, 4] });
    expect(reports[0].stats.meanParts).toBeLessThanOrEqual(4);
    expect(reports[reports.length - 1].best.genome.parts.length).toBeGreaterThanOrEqual(8);
    log(`topology: meanParts ${reports[0].stats.meanParts.toFixed(2)} → ${reports[reports.length - 1].stats.meanParts.toFixed(2)}`);
  });
});

describe('GA and ES beat random search on a rugged problem (equal evaluation budgets)', () => {
  it('Rastrigin, 8 genes, 12 seeds, 1920 evaluations each', async () => {
    const seeds = Array.from({ length: 12 }, (_, i) => i + 1);
    const res = await compareAlgorithms({
      algorithms: ['ga', 'es', 'random'], seeds, generations: 200, evaluationBudget: 1920,
      config: { populationSize: 48 }, ops: createToyOps({ minParts: 8, maxParts: 8, fixedTopology: true }), ctx: TOY_CONTEXT,
      makeEvaluator: () => createSyntheticEvaluator({ problem: 'rastrigin', dims: 8 }),
    });
    for (const s of res.summaries) {
      log(`rastrigin ${s.algorithm}: mean ${s.mean.toFixed(4)} ± ${s.std.toFixed(4)} median ${s.median.toFixed(4)} (evals ${s.runs[0].evaluations})`);
      for (const r of s.runs) expect(r.evaluations).toBeGreaterThanOrEqual(1920);
    }
    for (const p of res.pairwise) log(`  ${p.a} vs ${p.b}: U=${p.u} p=${p.p.toExponential(2)} p_holm=${p.pAdjusted.toExponential(2)} A12=${p.a12.toFixed(2)} better=${p.better}`);
    const pair = (a: AlgorithmId, b: AlgorithmId) => res.pairwise.find((p) => p.a === a && p.b === b)!;
    expect(pair('ga', 'random').better).toBe('ga');
    expect(pair('es', 'random').better).toBe('es');
    expect(pair('ga', 'random').pAdjusted).toBeLessThan(0.01);
    expect(pair('es', 'random').pAdjusted).toBeLessThan(0.01);
  });
});

describe('quality diversity', () => {
  it('MAP-Elites reaches higher behaviour-space coverage than GA', async () => {
    const meCov: number[] = [], gaCovFinal: number[] = [], gaCovEver: number[] = [];
    for (let seed = 1; seed <= 5; seed++) {
      const me = await runOnce({ algorithm: 'map-elites', seed, mapElitesDims: [0, 1], mapElitesResolution: 16 }, 'rastrigin', 6, 40);
      const ga = await runOnce({ algorithm: 'ga', seed }, 'rastrigin', 6, 40);
      meCov.push(me.reports[40].stats.coverage);
      gaCovFinal.push(gridCoverage(ga.reports[40].population.map((p) => p.result.behavior), [0, 1], 16));
      gaCovEver.push(gridCoverage(ga.reports.flatMap((r) => r.population.map((p) => p.result.behavior)), [0, 1], 16));
      const internal = me.engine.getState().internal as { mapElites: { qdScore: number } };
      expect(internal.mapElites.qdScore).toBeGreaterThan(0);
    }
    log(`coverage (16×16 grid, 40 gens): MAP-Elites ${mean(meCov).toFixed(3)}, GA final pop ${mean(gaCovFinal).toFixed(3)}, GA all-ever ${mean(gaCovEver).toFixed(3)}`);
    for (let i = 0; i < 5; i++) { expect(meCov[i]).toBeGreaterThan(gaCovEver[i]); expect(meCov[i]).toBeGreaterThan(gaCovFinal[i]); }
  });

  it('novelty search escapes a deceptive trap that fitness-driven GA falls into', async () => {
    const nsBest: number[] = [], gaBest: number[] = [];
    for (let seed = 1; seed <= 10; seed++) {
      // population 48 pinned (the default when this property was established; the default is now 32)
      const ns = await runOnce({ algorithm: 'novelty', seed, noveltyWeight: 1, populationSize: 48 }, 'deceptive', 8, 80);
      const ga = await runOnce({ algorithm: 'ga', seed, populationSize: 48 }, 'deceptive', 8, 80);
      nsBest.push(ns.reports[80].stats.bestEver);
      gaBest.push(ga.reports[80].stats.bestEver);
    }
    const nsSucc = nsBest.filter((f) => f >= 1).length, gaSucc = gaBest.filter((f) => f >= 1).length;
    const t = mannWhitneyU(nsBest, gaBest);
    log(`deceptive trap (8 genes, 80 gens, 10 seeds): novelty solved ${nsSucc}/10 (mean best ${mean(nsBest).toFixed(3)}), GA solved ${gaSucc}/10 (mean best ${mean(gaBest).toFixed(3)}); MWU p=${t.p.toExponential(2)} A12=${t.a12.toFixed(2)}`);
    expect(nsSucc).toBeGreaterThanOrEqual(8);
    expect(gaSucc).toBeLessThanOrEqual(2);
    expect(t.p).toBeLessThan(0.01);
  });
});

describe('multi-objective', () => {
  it('NSGA-II approximates the known ZDT1 Pareto front', async () => {
    const hv0: number[] = [], hv1: number[] = [];
    for (let seed = 1; seed <= 3; seed++) {
      const { reports } = await runOnce({ algorithm: 'nsga2', seed, populationSize: 48 }, 'zdt1', 5, 60);
      const hv = (r: GenerationReport) => hypervolume2D(r.archive.map((a) => [a.result.score.normalized.o1, a.result.score.normalized.o2]));
      hv0.push(hv(reports[0]));
      hv1.push(hv(reports[60]));
      expect(reports[60].stats.archiveSize).toBe(reports[60].archive.length);
      // the front spans the trade-off
      const o1 = reports[60].archive.map((a) => a.result.score.normalized.o1);
      expect(Math.max(...o1) - Math.min(...o1)).toBeGreaterThan(0.8);
    }
    log(`ZDT1 hypervolume: initial ${mean(hv0).toFixed(4)} → ${mean(hv1).toFixed(4)} after 60 gens (true front ${ZDT1_TRUE_HYPERVOLUME.toFixed(4)})`);
    for (let i = 0; i < 3; i++) {
      expect(hv1[i]).toBeGreaterThan(hv0[i]);
      expect(hv1[i]).toBeGreaterThan(0.9 * ZDT1_TRUE_HYPERVOLUME);
    }
  });
});
