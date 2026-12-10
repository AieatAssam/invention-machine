/**
 * compare — algorithm comparison on the REAL physics evaluator.
 *
 *   npx tsx scripts/experiments/compare.ts --challenges sprint,crate-lift,gap-bridge \
 *       --algorithms ga,es,novelty,map-elites,nsga2,random --seeds 8 --generations 17 --pop 20 \
 *       --out docs/experiments/main.json [--seeds-by ga=8,random=8] [--jobs 2] [--robust] [--seed-base 1] [--budget N] [--config '{"crossoverRate":0.5}']
 *
 * Every (challenge, algorithm, seed) cell runs `compareAlgorithms` with a single
 * algorithm and seed, through a recording wrapper around the real Rapier
 * evaluator. Budgets are equal in EVALUATIONS: budget = pop × (generations + 1)
 * unless --budget is given; each run continues until it has used ≥ budget
 * evaluations and is scored by its best-ever fitness at ≤ budget evaluations.
 *
 * Resumable: finished cells are appended to `<out without .json>.runs.jsonl`
 * and skipped on restart. `--jobs 2` runs two shard processes (child processes).
 * When all cells are done, the summary (`<out>`) is (re)written by aggregate.ts.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ALGORITHM_IDS, type AlgorithmId, type EvolutionConfig } from '../../src/core';
import { appendCell, cellKey, parseArgs, readCells, runCell, seedList, type CellSpec } from './lib';
import { aggregate } from './aggregate';

const argv = process.argv.slice(2);
const a = parseArgs(argv);
const challenges = (a.get('challenges', 'sprint') as string).split(',').filter(Boolean);
const algorithms = (a.get('algorithms', ALGORITHM_IDS.join(',')) as string).split(',').filter(Boolean) as AlgorithmId[];
for (const al of algorithms) if (!ALGORITHM_IDS.includes(al)) { console.error(`unknown algorithm ${al}`); process.exit(2); }
const nSeeds = Number(a.get('seeds', '8'));
const seedBase = Number(a.get('seed-base', '1'));
const generations = Number(a.get('generations', '17'));
const pop = Number(a.get('pop', '20'));
const budget = Number(a.get('budget', String(pop * (generations + 1))));
const robust = a.has('robust');
const out = a.get('out', 'docs/experiments/compare.json') as string;
const jsonl = out.replace(/\.json$/, '') + '.runs.jsonl';
const jobs = Math.max(1, Math.min(2, Number(a.get('jobs', '1'))));
const shard = a.get('shard');
// Per-algorithm seed counts, e.g. --seeds-by ga=8,es=8,random=8 (others use --seeds).
const seedsBy = Object.fromEntries((a.get('seeds-by', '') as string).split(',').filter(Boolean).map((kv) => { const [k, v] = kv.split('='); return [k, Number(v)]; }));
const config = JSON.parse(a.get('config', '{}') as string) as Partial<EvolutionConfig>;

const cells: CellSpec[] = [];
const maxSeeds = Math.max(nSeeds, ...Object.values(seedsBy));
for (const challenge of challenges) for (const seed of seedList(maxSeeds, seedBase)) for (const algorithm of algorithms) {
  if (seed - seedBase < (seedsBy[algorithm] ?? nSeeds)) cells.push({ challenge, algorithm, seed, pop, budget, robust, config });
}

async function runShard(k: number, n: number): Promise<void> {
  const done = readCells(jsonl);
  const mine = cells.filter((_, i) => i % n === k).filter((c) => !done.has(cellKey(c)));
  const tag = n > 1 ? `[shard ${k + 1}/${n}] ` : '';
  let i = 0;
  for (const c of mine) {
    i++;
    const t0 = Date.now();
    const r = await runCell(c);
    appendCell(jsonl, r);
    console.log(`${tag}${i}/${mine.length} ${cellKey(c)}  gen0 ${r.gen0Best.toFixed(4)} → final ${r.finalBest.toFixed(4)}  evals ${r.evaluations}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
}

if (shard) {
  const [k, n] = shard.split('/').map(Number);
  await runShard(k, n);
} else {
  const pending = cells.filter((c) => !readCells(jsonl).has(cellKey(c))).length;
  console.log(`${cells.length} cells (${pending} pending), budget ${budget} evaluations/run, pop ${pop}, robust=${robust}, jobs=${jobs} → ${jsonl}`);
  if (jobs === 1) await runShard(0, 1);
  else {
    const self = fileURLToPath(import.meta.url);
    await Promise.all(Array.from({ length: jobs }, (_, k) => new Promise<void>((res, rej) => {
      const p = spawn(process.execPath, [...process.execArgv, self, ...argv, '--shard', `${k}/${jobs}`], { stdio: 'inherit' });
      p.on('exit', (code) => (code === 0 ? res() : rej(new Error(`shard ${k} exited with ${code}`))));
    })));
  }
  const all = readCells(jsonl);
  const missing = cells.filter((c) => !all.has(cellKey(c)));
  if (missing.length) { console.error(`${missing.length} cells missing`); process.exit(1); }
  const command = `npx tsx scripts/experiments/compare.ts ${argv.filter((x, i) => x !== '--jobs' && argv[i - 1] !== '--jobs').join(' ')}`;
  aggregate(cells.map((c) => all.get(cellKey(c))!), out, command);
  console.log(`summary → ${out}`);
}
