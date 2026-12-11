/**
 * Deterministic CI regression test for the strongest affordable result of docs/EVOLUTION.md §F (criterion 5).
 *
 * Challenge: energy-regenerative (the fastest challenge, ≈ 50 ms per evaluation on the measured runs), budget
 * 160 evaluations (best-so-far at ≤ 160), population 32, speciation off, seeds 1–10, GA vs random search with
 * the product evaluation path (see paired-study.ts). 20 cells run in 4 child processes (paired-cell-worker.ts),
 * which is how the test fits the 90 s target on 4 cores. Every run is seeded; nothing reads the clock or Math.random.
 *
 * Measured with tests/experiments/paired-study.ts on this VM (the same 10 seeds; the study's 640-evaluation runs
 * were prefix-evaluated at ≤ 160 from the stored curves, and this test re-runs the cells for real):
 *   GA best at 160 vs random best at 160, per seed (GA / random / generation 0 shared):
 *     1: 0.326 / 0.189 / 0.086   2: 0.115 / 0.108 / 0.087   3: 0.113 / 0.177 / 0.086   4: 0.115 / 0.115 / 0.085
 *     5: 0.114 / 0.112 / 0.085   6: 0.171 / 0.115 / 0.087   7: 0.104 / 0.106 / 0.084   8: 0.463 / 0.131 / 0.131
 *     9: 0.280 / 0.115 / 0.086  10: 0.411 / 0.117 / 0.117
 *   GA wins 8 of 10 seeds (2 losses, 0 ties). Mean paired difference +0.093, seeded bootstrap 95 % CI
 *   [+0.015, +0.175]; GA improvement over its own generation 0: mean +0.128, minimum +0.020 (seed 7).
 *
 * Assertions and margins (each about half of the measured value, or the lower end of its range, so the test
 * catches a regression and not normal variation; the measured values are deterministic, so any failure is a
 * behaviour change):
 *   - GA wins on at least 7 of 10 paired seeds                       (measured 8)
 *   - mean paired difference (GA − random) at least +0.04            (measured +0.093)
 *   - GA improves on its generation-0 best on every seed by ≥ 0.01   (measured minimum +0.020)
 *   - mean GA improvement over generation 0 at least +0.05           (measured +0.128)
 * Caveat: the seeds and challenge were chosen after looking at the 640-evaluation study. This test is a
 * regression guard on those seeds; it is not independent evidence. The independent evidence is the full study
 * (docs/EVOLUTION.md §F) with corrected p-values.
 */
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const CHALLENGE = 'energy-regenerative';
const BUDGET = 160;
const POP = 32;
const SEEDS = Array.from({ length: 10 }, (_, i) => i + 1);
const WORKERS = 4;
const TSX_CLI = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
const WORKER = fileURLToPath(new URL('./paired-cell-worker.ts', import.meta.url));

interface Row { key: string; algorithm: 'ga' | 'random'; seed: number; finalBest: number; gen0Best: number; evaluations: number; wallMs: number }
let rows: Row[] = [];
let elapsedMs = 0;

beforeAll(async () => {
  const t0 = Date.now();
  const cells = SEEDS.flatMap((seed) => (['ga', 'random'] as const).map((algorithm) => ({ challenge: CHALLENGE, algorithm, seed, pop: POP, budget: BUDGET })));
  const shards = Array.from({ length: WORKERS }, (_, k) => cells.filter((_c, i) => i % WORKERS === k));
  const outs = await Promise.all(shards.map((shard) => new Promise<string>((resolve, reject) => {
    execFile(process.execPath, [TSX_CLI, WORKER, JSON.stringify(shard)], { maxBuffer: 1 << 24, timeout: 240_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${err.message}\n${stderr}`));
      else resolve(stdout);
    });
  })));
  rows = outs.flatMap((o) => o.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row));
  elapsedMs = Date.now() - t0;
  const ga = SEEDS.map((s) => rows.find((r) => r.algorithm === 'ga' && r.seed === s)!);
  const rnd = SEEDS.map((s) => rows.find((r) => r.algorithm === 'random' && r.seed === s)!);
  for (let i = 0; i < SEEDS.length; i++) {
    console.log(`[paired-regression] seed ${SEEDS[i]}: GA ${ga[i].finalBest.toFixed(4)} random ${rnd[i].finalBest.toFixed(4)} gen0 ${ga[i].gen0Best.toFixed(4)} (GA evals ${ga[i].evaluations})`);
  }
  console.log(`[paired-regression] 20 cells in ${(elapsedMs / 1000).toFixed(1)} s on ${WORKERS} workers`);
}, 300_000);

const pick = (algorithm: 'ga' | 'random') => SEEDS.map((s) => rows.find((r) => r.algorithm === algorithm && r.seed === s)!);
const TIE = 1e-9;

describe('paired regression: GA vs random search, energy-regenerative, 160 evaluations, seeds 1–10', () => {
  it('runs every cell with the budget (random exactly 160, GA ≥ 160)', () => {
    expect(rows).toHaveLength(2 * SEEDS.length);
    for (const r of pick('random')) expect(r.evaluations, `random seed ${r.seed}`).toBe(BUDGET);
    for (const r of pick('ga')) expect(r.evaluations, `GA seed ${r.seed}`).toBeGreaterThanOrEqual(BUDGET);
  });

  it('both arms start from the same generation 0 on every seed', () => {
    const ga = pick('ga'), rnd = pick('random');
    for (let i = 0; i < SEEDS.length; i++) expect(ga[i].gen0Best, `seed ${SEEDS[i]}`).toBe(rnd[i].gen0Best);
  });

  it('GA beats random search on at least 7 of 10 paired seeds (measured 8)', () => {
    const ga = pick('ga'), rnd = pick('random');
    const wins = ga.filter((g, i) => g.finalBest > rnd[i].finalBest + TIE).length;
    expect(wins).toBeGreaterThanOrEqual(7);
  });

  it('mean paired improvement over random search is at least +0.04 (measured +0.093)', () => {
    const ga = pick('ga'), rnd = pick('random');
    const meanDiff = ga.reduce((s, g, i) => s + (g.finalBest - rnd[i].finalBest), 0) / SEEDS.length;
    expect(meanDiff).toBeGreaterThanOrEqual(0.04);
  });

  it('GA improves on its own generation 0 on every seed by ≥ 0.01 and on average by ≥ 0.05 (measured min +0.020, mean +0.128)', () => {
    const gains = pick('ga').map((g) => g.finalBest - g.gen0Best);
    for (let i = 0; i < SEEDS.length; i++) expect(gains[i], `seed ${SEEDS[i]}`).toBeGreaterThanOrEqual(0.01);
    expect(gains.reduce((s, x) => s + x, 0) / gains.length).toBeGreaterThanOrEqual(0.05);
  });

  // Wall-clock is reported, not asserted: it measured 45–49 s on the 4-core dev VM and 145 s on the
  // GitHub runner, and a hardware-dependent bound says nothing about the experiment's result.
  it('reports its wall-clock time', () => {
    console.info(`[paired-regression] ${(elapsedMs / 1000).toFixed(1)} s`);
    expect(elapsedMs).toBeGreaterThan(0);
  });
});
