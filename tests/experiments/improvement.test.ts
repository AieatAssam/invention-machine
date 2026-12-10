/**
 * Regression test for the core scientific claim: on the real physics stack,
 * evolution improves on its initial population and beats random search at an
 * equal evaluation budget, evolves topology, and is reproducible.
 *
 * Budget chosen with scripts/experiments (see docs/EVOLUTION.md §Regression test);
 * the effect was checked to be stable over repeated runs of this file.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { runCell, type CellResult } from '../../scripts/experiments/lib';

const SEEDS = [1, 2, 3, 4];
const POP = 10;
const BUDGET = 60; // evaluations per run (random search = 6 generations of 10)
const base = { challenge: 'sprint', pop: POP, budget: BUDGET, robust: false } as const;

const ga: CellResult[] = [];
const rnd: CellResult[] = [];

beforeAll(async () => {
  for (const seed of SEEDS) {
    ga.push(await runCell({ ...base, algorithm: 'ga', seed }));
    rnd.push(await runCell({ ...base, algorithm: 'random', seed }));
  }
}, 170_000);

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

describe('evolution on the real physics stack (sprint)', () => {
  it('(a) GA best-ever after the budget exceeds its generation-0 best for every seed', () => {
    for (const r of ga) expect(r.finalBest, `seed ${r.seed}`).toBeGreaterThan(r.gen0Best);
  });

  it('(b) mean GA final best > mean random-search final best at equal evaluations', () => {
    for (const r of [...ga, ...rnd]) expect(r.evaluations).toBeGreaterThanOrEqual(BUDGET);
    expect(mean(ga.map((r) => r.finalBest))).toBeGreaterThan(mean(rnd.map((r) => r.finalBest)));
  });

  it('(c) in at least one seed the champion topology differs from all its generation-0 ancestors', () => {
    const differs = ga.filter((r) => r.champion && !r.champion.rootSigs.includes(r.champion.sig));
    expect(differs.length).toBeGreaterThan(0);
  });

  it('(d) identical seeds give identical curves (bitwise)', async () => {
    const again = await runCell({ ...base, algorithm: 'ga', seed: SEEDS[0] });
    expect(again.curve).toEqual(ga[0].curve);
    expect(again.evalHash).toBe(ga[0].evalHash);
  }, 60_000);
});
