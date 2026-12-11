/**
 * Multi-strategy comparison on the PRODUCT evaluation path (docs/EVOLUTION.md, "Strategy comparison").
 *
 *   npx tsx tests/experiments/strategy-study.ts            # 90 runs on 4 worker processes, writes strategies.json
 *
 * Design: algorithms ga, es, novelty, map-elites, nsga2, random; challenges crate-lift, handling-stack,
 * energy-regenerative; seeds 1–5; equal budget 320 evaluations (best-so-far at ≤ 320); population 32; speciation
 * off. Every cell uses runPairedCell (the same evaluator, context and defaults as runHeadless).
 *
 * Statistics: per challenge, each algorithm vs random search on the paired seeds (wins/losses/ties, exact
 * two-sided Wilcoxon and sign test). With 5 seeds the smallest possible two-sided exact p is 0.0625, so no single
 * challenge can reach p < 0.05; the pooled test over the 15 challenge × seed pairs per algorithm is the only place
 * where significance is possible. Holm is applied across the five algorithm-vs-random pooled tests.
 */
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AlgorithmId } from '../../src/core';
import { mean, median, std } from '../../src/evolution';
import { holm, signTestTwoSided, wilcoxonTwoSided } from './paired-study';

const ALGORITHMS: AlgorithmId[] = ['ga', 'es', 'novelty', 'map-elites', 'nsga2', 'random'];
const CHALLENGES = ['crate-lift', 'handling-stack', 'energy-regenerative'];
const SEEDS = [1, 2, 3, 4, 5];
const BUDGET = 320;
const POP = 32;
const WORKERS = 4;
const TIE = 1e-9;
const TSX_CLI = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
const WORKER = fileURLToPath(new URL('./paired-cell-worker.ts', import.meta.url));
const OUT = fileURLToPath(new URL('./strategies.json', import.meta.url));

interface Row { key: string; algorithm: AlgorithmId; seed: number; finalBest: number; gen0Best: number; evaluations: number; wallMs: number; challenge?: string }

async function runAll(): Promise<Row[]> {
  const cells = CHALLENGES.flatMap((challenge) => SEEDS.flatMap((seed) => ALGORITHMS.map((algorithm) => ({ challenge, algorithm, seed, pop: POP, budget: BUDGET }))));
  const shards = Array.from({ length: WORKERS }, (_, k) => cells.filter((_c, i) => i % WORKERS === k));
  const outs = await Promise.all(shards.map((shard) => new Promise<string>((resolve, reject) => {
    execFile(process.execPath, [TSX_CLI, WORKER, JSON.stringify(shard)], { maxBuffer: 1 << 24, timeout: 3_600_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${err.message}\n${stderr}`));
      else resolve(stdout);
    });
  })));
  const rows = outs.flatMap((o) => o.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row));
  for (const r of rows) r.challenge = r.key.split('|')[0];
  return rows;
}

function summarise(rows: Row[]) {
  const get = (c: string, a: AlgorithmId) => SEEDS.map((s) => rows.find((r) => r.challenge === c && r.algorithm === a && r.seed === s)!);
  const perChallenge = CHALLENGES.map((challenge) => {
    const rnd = get(challenge, 'random').map((r) => r.finalBest);
    const algs = ALGORITHMS.map((algorithm) => {
      const xs = get(challenge, algorithm);
      const f = xs.map((r) => r.finalBest);
      const d = f.map((x, i) => x - rnd[i]);
      return {
        algorithm, mean: mean(f), sd: std(f, true), median: median(f),
        wins: d.filter((x) => x > TIE).length, losses: d.filter((x) => x < -TIE).length,
        ties: d.filter((x) => Math.abs(x) <= TIE).length, pWilcoxon: wilcoxonTwoSided(d), pSign: signTestTwoSided(d),
        finalBest: f, evaluations: xs.map((r) => r.evaluations),
      };
    });
    return { challenge, random: { mean: mean(rnd), sd: std(rnd, true), median: median(rnd) }, algorithms: algs };
  });
  const pooled = ALGORITHMS.filter((a) => a !== 'random').map((algorithm) => {
    const d = CHALLENGES.flatMap((c) => {
      const rnd = get(c, 'random').map((r) => r.finalBest);
      return get(c, algorithm).map((r, i) => r.finalBest - rnd[i]);
    });
    return { algorithm, pairs: d.length, wins: d.filter((x) => x > TIE).length, losses: d.filter((x) => x < -TIE).length, ties: d.filter((x) => Math.abs(x) <= TIE).length, meanDiff: mean(d), pWilcoxon: wilcoxonTwoSided(d), pSign: signTestTwoSided(d) };
  });
  const hW = holm(pooled.map((p) => p.pWilcoxon)), hS = holm(pooled.map((p) => p.pSign));
  pooled.forEach((p, i) => { (p as Record<string, number>).pWilcoxonHolm = hW[i]; (p as Record<string, number>).pSignHolm = hS[i]; });
  return { perChallenge, pooled };
}

const f = (x: number, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : 'n/a');

export function markdown(s: ReturnType<typeof summarise>): string {
  const out: string[] = [];
  for (const pc of s.perChallenge) {
    out.push(`**${pc.challenge}** (320 evaluations, 5 seeds; random mean ${f(pc.random.mean)} ± ${f(pc.random.sd)})`, '');
    out.push('| algorithm | mean ± sd | median | wins/losses/ties vs random | Wilcoxon p (exact, min 0.0625) | sign p |', '|---|---|---|---|---|---|');
    for (const a of pc.algorithms) out.push(`| ${a.algorithm} | ${f(a.mean)} ± ${f(a.sd)} | ${f(a.median)} | ${a.wins}/${a.losses}/${a.ties} | ${f(a.pWilcoxon, 4)} | ${f(a.pSign, 4)} |`);
    out.push('');
  }
  out.push('**Pooled over the 3 challenges × 5 seeds (15 pairs per algorithm vs random; Holm across the 5 algorithms)**', '');
  out.push('| algorithm | pairs | wins/losses/ties | mean diff vs random | Wilcoxon p | Holm | sign p | Holm |', '|---|---|---|---|---|---|---|---|');
  for (const p of s.pooled as Array<Record<string, number | string>>) {
    out.push(`| ${p.algorithm} | ${p.pairs} | ${p.wins}/${p.losses}/${p.ties} | ${f(p.meanDiff as number)} | ${f(p.pWilcoxon as number, 4)} | ${f(p.pWilcoxonHolm as number, 4)} | ${f(p.pSign as number, 4)} | ${f(p.pSignHolm as number, 4)} |`);
  }
  return out.join('\n');
}

async function main(): Promise<void> {
  const t0 = Date.now();
  const rows = await runAll();
  const s = summarise(rows);
  const elapsed = (Date.now() - t0) / 1000;
  writeFileSync(OUT, JSON.stringify({
    protocol: {
      algorithms: ALGORITHMS, challenges: CHALLENGES, seeds: SEEDS, budget: BUDGET, pop: POP, config: { speciation: false },
      runner: 'runPairedCell (product evaluator, genomeContextFor, normalizeConfig defaults), 4 worker processes',
      score: 'best-so-far at <= budget evaluations',
    },
    command: 'npx tsx tests/experiments/strategy-study.ts',
    wallSeconds: elapsed,
    summary: s,
    runs: rows.map(({ key, algorithm, seed, challenge, finalBest, gen0Best, evaluations, wallMs }) => ({ key, challenge, algorithm, seed, finalBest, gen0Best, evaluations, wallMs })),
  }, null, 2) + '\n');
  console.log(markdown(s));
  console.log(`wall ${elapsed.toFixed(0)} s → ${OUT}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => { console.error(e); process.exit(1); });
}
