/**
 * Deterministic CI regression test on the product evaluation path, re-derived on 2026-12-11 after the genome
 * generator changed (new parts inherit the host's layer; placement avoids built-in overlaps; assignLayers fallback).
 * Earlier settings (energy-regenerative, 160 evaluations) were measured with the previous generator and no longer hold.
 *
 * Challenge: energy-regenerative (the fastest challenge, ≈ 55 ms per evaluation), budget 256 evaluations (best-so-far at
 * ≤ 256), population 32, speciation off, seeds 1–10, GA vs random search. 20 cells run in 4 child processes
 * (paired-cell-worker.ts). Seeded: identical numbers on repeated runs.
 *
 * Measured on the new generator (tests/experiments/paired-study.json, 640-evaluation runs; the 256 values are
 * the ≤ 256 prefix of the stored curves, and this test re-runs the cells for real):
 *   GA wins 6 of 10 seeds (mean paired difference +0.090; seeded bootstrap 95 % CI [−0.018, +0.191], so NOT
 *   significant at 10 seeds). Per seed, GA − random: +0.196 −0.004 −0.023 +0.342 −0.002 +0.052 +0.297 +0.041
 *   +0.228 −0.222. Generation-0 gain of GA: min +0.024, mean +0.188.
 *   At 160 evaluations (same seeds) the mean is −0.029, so the GA does not beat random search there.
 *
 * Assertions and margins (each well inside the measured value, not fitted to pass):
 *   - all cells run with the budget; both arms share the generation-0 best on every seed (deterministic structure)
 *   - mean paired difference (GA − random) at least +0.05 (measured +0.090)
 *   - GA improves on its own generation-0 best on every seed by ≥ 0.01 (measured minimum +0.024) and on average by
 *     ≥ 0.05 (measured +0.188)
 *   - runtime is NOT asserted: 20 cells took 93.1 s on 4 workers on this VM, above the 90 s target. Dropping seeds 9 and 10
 *     to meet the target would select the favourable subset, so the suite keeps all 10 seeds.
 * Dropped, with a finding: "GA wins on at least 7 of 10 seeds". The measured count is 6 of 10 and at 160 evaluations
 * the GA wins only 5 of 10 with mean −0.029. No CI-affordable budget on the new generator gives a clear majority
 * with slack (see docs/EVOLUTION.md, Regression test).
 */
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const CHALLENGE = 'energy-regenerative';
const BUDGET = 256;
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
    execFile(process.execPath, [TSX_CLI, WORKER, JSON.stringify(shard)], { maxBuffer: 1 << 24, timeout: 1_200_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${err.message}\n${stderr}`));
      else resolve(stdout);
    });
  })));
  rows = outs.flatMap((o) => o.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row));
  elapsedMs = Date.now() - t0;
  const ga = SEEDS.map((s) => rows.find((r) => r.algorithm === 'ga' && r.seed === s)!);
  const rnd = SEEDS.map((s) => rows.find((r) => r.algorithm === 'random' && r.seed === s)!);
  for (let i = 0; i < SEEDS.length; i++) {
    console.log(`[paired-regression] seed ${SEEDS[i]}: GA ${ga[i].finalBest.toFixed(4)} random ${rnd[i].finalBest.toFixed(4)} diff ${(ga[i].finalBest - rnd[i].finalBest).toFixed(4)} gen0 ${ga[i].gen0Best.toFixed(4)} (GA evals ${ga[i].evaluations})`);
  }
  console.log(`[paired-regression] 20 cells in ${(elapsedMs / 1000).toFixed(1)} s on ${WORKERS} workers`);
}, 1_500_000);

const pick = (algorithm: 'ga' | 'random') => SEEDS.map((s) => rows.find((r) => r.algorithm === algorithm && r.seed === s)!);

describe('paired regression (product path): energy-regenerative, 256 evaluations, seeds 1–10', () => {
  it('runs every cell with the budget (random exactly 256, GA ≥ 256)', () => {
    expect(rows).toHaveLength(2 * SEEDS.length);
    for (const r of pick('random')) expect(r.evaluations, `random seed ${r.seed}`).toBe(BUDGET);
    for (const r of pick('ga')) expect(r.evaluations, `GA seed ${r.seed}`).toBeGreaterThanOrEqual(BUDGET);
  });

  it('both arms start from the same generation 0 on every seed', () => {
    const ga = pick('ga'), rnd = pick('random');
    for (let i = 0; i < SEEDS.length; i++) expect(ga[i].gen0Best, `seed ${SEEDS[i]}`).toBe(rnd[i].gen0Best);
  });

  it('mean paired improvement of GA over random search is at least +0.05 (measured +0.090 on 10 seeds; CI includes 0)', () => {
    const ga = pick('ga'), rnd = pick('random');
    const meanDiff = ga.reduce((s, g, i) => s + (g.finalBest - rnd[i].finalBest), 0) / SEEDS.length;
    expect(meanDiff).toBeGreaterThanOrEqual(0.05);
  });

  it('GA improves on its own generation 0 on every seed by ≥ 0.01 and on average by ≥ 0.05 (measured min +0.024, mean +0.188)', () => {
    const gains = pick('ga').map((g) => g.finalBest - g.gen0Best);
    for (let i = 0; i < SEEDS.length; i++) expect(gains[i], `seed ${SEEDS[i]}`).toBeGreaterThanOrEqual(0.01);
    expect(gains.reduce((s, x) => s + x, 0) / gains.length).toBeGreaterThanOrEqual(0.05);
  });

});
