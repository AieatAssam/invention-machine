/**
 * repro — Experiment D: reproducibility of the real stack.
 *
 *   npx tsx scripts/experiments/repro.ts [--out docs/experiments/repro.json]
 *
 * 1. Same (challenge, algorithm, seed, config) run twice in one process → identical
 *    best-so-far curve and identical hash over every evaluated fitness/behaviour bit pattern.
 * 2. The same run in a fresh child process (new Rapier WASM instance) → identical.
 * 3. Evaluation is independent of scheduling / worker count: N genomes evaluated
 *    sequentially on the main thread vs. split across 2 worker_threads in reversed
 *    order → bit-identical fitness and behaviour for every genome.
 * 4. Control: a different seed gives a different run.
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Rng, type Genome } from '../../src/core';
import { genomeOps } from '../../src/genome';
import { evaluateGenome } from '../../src/runtime';
import { realRuntimeDeps } from '../../src/runtime/deps.real';
import { contextFor, evalSeedFor, f64hex, loadChallenge, parseArgs, runCell, type CellSpec } from './lib';

const self = fileURLToPath(import.meta.url);

async function evalAll(challenge: string, genomes: Genome[]): Promise<Record<string, string>> {
  const spec = await loadChallenge(challenge);
  await realRuntimeDeps.initPhysics();
  const out: Record<string, string> = {};
  for (const g of genomes) {
    const r = evaluateGenome(realRuntimeDeps, spec, g, { seed: 7 });
    out[g.id] = [r.fitness, ...r.behavior, r.physical.energyUsed].map(f64hex).join(':');
  }
  return out;
}

if (!isMainThread) {
  const { challenge, genomes } = workerData as { challenge: string; genomes: Genome[] };
  parentPort!.postMessage(await evalAll(challenge, genomes));
} else if (process.argv.includes('--child-cell')) {
  const spec = JSON.parse(process.argv[process.argv.indexOf('--child-cell') + 1]) as CellSpec;
  const r = await runCell(spec);
  process.stdout.write('RESULT ' + JSON.stringify({ curve: r.curve, evalHash: r.evalHash }) + '\n');
} else {
  const a = parseArgs(process.argv.slice(2));
  const out = a.get('out', 'docs/experiments/repro.json') as string;
  const report: Record<string, unknown> = { command: `npx tsx scripts/experiments/repro.ts --out ${out}`, node: process.version, platform: `${process.platform}-${process.arch}` };

  // 1 + 2: whole-run determinism, for two algorithms on two challenges
  const runs: Record<string, unknown>[] = [];
  for (const c of [
    { challenge: 'sprint', algorithm: 'ga', seed: 11, pop: 12, budget: 84, robust: false },
    { challenge: 'crate-lift', algorithm: 'map-elites', seed: 5, pop: 12, budget: 60, robust: false },
  ] as CellSpec[]) {
    const r1 = await runCell(c);
    const r2 = await runCell(c);
    const child = spawnSync(process.execPath, [...process.execArgv, self, '--child-cell', JSON.stringify(c)], { encoding: 'utf8', maxBuffer: 64 << 20 });
    const line = child.stdout.split('\n').find((l) => l.startsWith('RESULT '));
    const r3 = line ? JSON.parse(line.slice(7)) as { curve: unknown; evalHash: string } : null;
    const other = await runCell({ ...c, seed: c.seed + 1 });
    const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
    const row = {
      cell: `${c.challenge}|${c.algorithm}|seed ${c.seed}|pop ${c.pop}|budget ${c.budget}`,
      evaluations: r1.evaluations,
      hashRun1: r1.evalHash, hashRun2: r2.evalHash, hashChildProcess: r3?.evalHash ?? null,
      curveIdenticalSameProcess: same(r1.curve, r2.curve) && r1.evalHash === r2.evalHash,
      curveIdenticalFreshProcess: !!r3 && same(r1.curve, r3.curve) && r1.evalHash === r3.evalHash,
      differentSeedDiffers: other.evalHash !== r1.evalHash,
      curve: r1.curve.map((p) => [p.evaluations, p.best]),
      curveOtherSeed: other.curve.map((p) => [p.evaluations, p.best]),
    };
    console.log(JSON.stringify({ ...row, curve: undefined, curveOtherSeed: undefined }));
    runs.push(row);
  }
  report.runs = runs;

  // 3: worker-count / order independence of evaluation
  const challenge = 'sprint';
  const spec = await loadChallenge(challenge);
  const ctx = contextFor(spec, evalSeedFor(1));
  const rng = new Rng(2024);
  const genomes = Array.from({ length: 24 }, (_, i) => ({ ...genomeOps.random(ctx, rng), id: `r${i}` }));
  const seq = await evalAll(challenge, genomes);
  const rev = [...genomes].reverse();
  const halves = [rev.filter((_, i) => i % 2 === 0), rev.filter((_, i) => i % 2 === 1)];
  const par = await Promise.all(halves.map((gs) => new Promise<Record<string, string>>((res, rej) => {
    const w = new Worker(self, { workerData: { challenge, genomes: gs }, execArgv: process.execArgv });
    w.once('message', (m) => { res(m); void w.terminate(); });
    w.once('error', rej);
  })));
  const merged = Object.assign({}, ...par) as Record<string, string>;
  const mismatches = genomes.filter((g) => seq[g.id] !== merged[g.id]).map((g) => g.id);
  report.workerIndependence = {
    challenge, genomes: genomes.length, mainThreadSequential: 'one Rapier instance, in order',
    workers: '2 worker_threads (separate WASM instances), reversed and interleaved order',
    comparedBits: 'fitness, 8 behaviour values, energyUsed (float64 bit patterns)',
    mismatches, identical: mismatches.length === 0,
  };
  console.log(JSON.stringify(report.workerIndependence));
  writeFileSync(out, JSON.stringify(report, null, 1));
  console.log(`→ ${out}`);
}
