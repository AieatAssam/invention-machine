/**
 * Regression test for the core experimental claims on the real physics stack.
 * See docs/EVOLUTION.md §Regression test and §F (after tuning, 2026-12-10).
 *
 * Challenge: crate-lift (seed challenge, handling), GA with the default
 * configuration except population 32 and speciation off (configuration B of
 * docs/EVOLUTION.md §F, validated there on 8 seeds), seeds 1–4, equal evaluation budgets of 96 scored by
 * best-so-far at ≤ 96 evaluations (GA: 88 counted, random search: 96).
 *
 * (a) GA best-ever after the budget > its generation-0 best, every seed.
 * (b) Mean GA final best > mean random-search final best at equal evaluations.
 *     History: until 2026-12-10 this was pinned as a KNOWN NEGATIVE result
 *     (`it.fails`, sprint, old defaults: GA 0.311 vs random 0.448 at 60
 *     evaluations). After the engine/default fixes it holds. Evidence beyond
 *     this smoke-sized check (8 seeds, 640–960 evaluations, Mann–Whitney U,
 *     A12) is in docs/experiments/tuned-*.json; at this budget the 8-seed means
 *     are GA 0.154 vs random 0.140 (seeds 1–4: 0.163 vs 0.135). Sprint is NOT
 *     used here: at small budgets it is a "jackpot" landscape on which random
 *     search wins on seeds 5–8 (see §F).
 * (c) In at least one seed the champion's topology (part/joint multiset)
 *     differs from all of its generation-0 ancestors.
 * (d) Identical seeds give bit-identical curves and evaluations.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { runCell, type CellResult } from '../../scripts/experiments/lib';

const SEEDS = [1, 2, 3, 4];
const POP = 32;
const BUDGET = 96; // evaluations per run (random search = 3 batches of 32)
const base = { challenge: 'crate-lift', pop: POP, budget: BUDGET, robust: false, config: { speciation: false } } as const;

const ga: CellResult[] = [];
const rnd: CellResult[] = [];

beforeAll(async () => {
  for (const seed of SEEDS) {
    ga.push(await runCell({ ...base, algorithm: 'ga', seed }));
    rnd.push(await runCell({ ...base, algorithm: 'random', seed }));
  }
}, 600_000);

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

describe('evolution on the real physics stack (crate-lift)', () => {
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

  it('(b) mean GA final best > mean random-search final best at equal evaluations', () => {
    const g = mean(ga.map((r) => r.finalBest)), r = mean(rnd.map((x) => x.finalBest));
    console.log(`[improvement] crate-lift @${BUDGET}: GA ${g.toFixed(4)} [${ga.map((x) => x.finalBest.toFixed(3))}] vs random ${r.toFixed(4)} [${rnd.map((x) => x.finalBest.toFixed(3))}]`);
    expect(g).toBeGreaterThan(r);
  });

  it('(c) in at least one seed the champion topology differs from all its generation-0 ancestors', () => {
    const differs = ga.filter((r) => r.champion && !r.champion.rootSigs.includes(r.champion.sig));
    expect(differs.length).toBeGreaterThan(0);
  });

  it('(d) identical seeds give identical curves (bitwise)', async () => {
    // a shorter rerun must reproduce the prefix of the full run exactly
    const again = await runCell({ ...base, budget: 60, algorithm: 'ga', seed: SEEDS[1] });
    expect(again.curve).toEqual(ga[1].curve.slice(0, again.curve.length));
    expect(again.gen0Best).toBe(ga[1].gen0Best);
  }, 300_000);
});
