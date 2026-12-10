/**
 * Regression test for the core experimental claims on the real physics stack
 * (sprint, fixed seeds, small budget). See docs/EVOLUTION.md §Regression test.
 *
 * (a) GA best-ever after the budget > its generation-0 best, every seed.
 * (b) KNOWN NEGATIVE RESULT, pinned: at test-sized budgets the default GA does
 *     NOT beat random search on sprint (measured: GA 0.311 vs random 0.448 mean
 *     final best at 60 evaluations; the same holds at 112, 208 and 500
 *     evaluations in docs/experiments). Written with `it.fails`, so this test
 *     starts FAILING the day GA overtakes random search here — then update
 *     docs/EVOLUTION.md and turn it into a positive assertion.
 * (c) In at least one seed the champion's topology (part/joint multiset)
 *     differs from all of its generation-0 ancestors.
 * (d) Identical seeds give bit-identical curves and evaluations.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { runCell, type CellResult } from '../../scripts/experiments/lib';

const SEEDS = [1, 2, 3, 4];
const POP = 10;
const BUDGET = 60; // evaluations per run (random search = 6 batches of 10)
const base = { challenge: 'sprint', pop: POP, budget: BUDGET, robust: false } as const;

const ga: CellResult[] = [];
const rnd: CellResult[] = [];

beforeAll(async () => {
  for (const seed of SEEDS) {
    ga.push(await runCell({ ...base, algorithm: 'ga', seed }));
    rnd.push(await runCell({ ...base, algorithm: 'random', seed }));
  }
}, 240_000);

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

describe('evolution on the real physics stack (sprint)', () => {
  it('(a) GA best-ever after the budget exceeds its generation-0 best for every seed', () => {
    for (const r of ga) expect(r.finalBest, `seed ${r.seed}`).toBeGreaterThan(r.gen0Best);
  });

  it('both algorithms start from the same generation 0 and use ≥ the same budget', () => {
    for (let i = 0; i < SEEDS.length; i++) {
      expect(ga[i].gen0Best).toBe(rnd[i].gen0Best);
      expect(ga[i].evaluations).toBeGreaterThanOrEqual(BUDGET);
      expect(rnd[i].evaluations).toBe(BUDGET);
    }
  });

  it.fails('(b) [known negative, pinned] mean GA final best > mean random-search final best at equal evaluations', () => {
    expect(mean(ga.map((r) => r.finalBest))).toBeGreaterThan(mean(rnd.map((r) => r.finalBest)));
  });

  it('(c) in at least one seed the champion topology differs from all its generation-0 ancestors', () => {
    const differs = ga.filter((r) => r.champion && !r.champion.rootSigs.includes(r.champion.sig));
    expect(differs.length).toBeGreaterThan(0);
  });

  it('(d) identical seeds give identical curves (bitwise)', async () => {
    const again = await runCell({ ...base, algorithm: 'ga', seed: SEEDS[1] });
    expect(again.curve).toEqual(ga[1].curve);
    expect(again.evalHash).toBe(ga[1].evalHash);
    expect(again.champion?.sig).toBe(ga[1].champion?.sig);
  }, 120_000);
});
