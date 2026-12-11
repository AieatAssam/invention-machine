/**
 * Child-process worker for paired-regression.test.ts: runs the cells given as a JSON array in argv[2] (one
 * runPairedCell each, sequentially) and prints one JSON line per finished cell on stdout. Used only to spread
 * the CI regression test over several cores; the physics and the seeds are identical to a single-process run.
 */
import { runPairedCell } from './paired-study';
import type { AlgorithmId } from '../../src/core';

interface CellSpec { challenge: string; algorithm: AlgorithmId; seed: number; pop: number; budget: number }

async function main(): Promise<void> {
  const cells = JSON.parse(process.argv[2] ?? '[]') as CellSpec[];
  for (const c of cells) {
    const r = await runPairedCell(c.challenge, c.algorithm, c.seed, c.pop, c.budget);
    process.stdout.write(JSON.stringify({
      key: r.key, algorithm: r.algorithm, seed: r.seed, finalBest: r.finalBest, gen0Best: r.gen0Best,
      evaluations: r.evaluations, wallMs: r.wallMs,
    }) + '\n');
  }
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
