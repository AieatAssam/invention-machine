/**
 * bench — real throughput on this machine (npm run bench).
 *
 *   npx tsx scripts/bench.ts [--genomes 16] [--challenges sprint,crate-lift,gap-bridge] [--out docs/experiments/bench.json] [--profile]
 *
 * --profile adds a per-phase breakdown of one evaluation as the app runs it (nominal and robust,
 * with an 8 fps preview replay): resolve, validate, world build, physics steps, objective tracker,
 * replay frames, finalize, summaries, dispose — to see whether anything besides stepping matters.
 * 1. Physics micro-benchmark: src/physics benchmarkPhysics (6-part motorised car, 1/120 s).
 * 2. Full evaluations (resolve + build + simulate + objectives) of N seeded random genomes per
 *    challenge, single thread: simulated steps/s and evaluations/s.
 * Records os.loadavg() because the numbers depend on what else the machine is doing.
 */
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import { Rng } from '../src/core';
import { genomeOps } from '../src/genome';
import type { ChallengeSpec, Genome, ObjectiveTracker, Simulation } from '../src/core';
import { evaluateGenome, type EvalDeps } from '../src/runtime';
import { realRuntimeDeps } from '../src/runtime/deps.real';
import { benchmarkPhysics } from '../src/physics/bench';
import { contextFor, evalSeedFor, loadChallenge, parseArgs } from './experiments/lib';

const a = parseArgs(process.argv.slice(2));
const n = Number(a.get('genomes', '16'));
const ids = (a.get('challenges', 'sprint,crate-lift,gap-bridge') as string).split(',');
const out = a.get('out', 'docs/experiments/bench.json') as string;
const profile = a.has('profile');

/** Wrap the eval deps so every phase of an evaluation is timed (shares the totals object). */
function timedDeps(d: EvalDeps, T: Record<string, number>): EvalDeps {
  const now = () => performance.now();
  const time = <R>(k: string, f: () => R): R => { const t = now(); try { return f(); } finally { T[k] = (T[k] ?? 0) + now() - t; } };
  return {
    ...d,
    resolveChallenge: (s, o) => time('resolve', () => d.resolveChallenge(s, o)),
    validateGenome: d.validateGenome && ((g, c) => time('validate', () => d.validateGenome!(g, c))),
    createObjectiveTracker: (s) => {
      const tr = time('tracker build', () => d.createObjectiveTracker(s));
      return { onStep: (p) => time('tracker', () => tr.onStep(p)), finalize: (p) => time('finalize', () => tr.finalize(p)) } as ObjectiveTracker;
    },
    createSimulation: (s: ChallengeSpec, g: Genome | null, o) => {
      const sim = time('world build', () => d.createSimulation(s, g, o));
      return new Proxy(sim, {
        get(target, k) {
          const v = (target as unknown as Record<PropertyKey, unknown>)[k];
          if (k === 'step') return () => time('physics step', () => target.step());
          if (k === 'frame') return () => time('replay frames', () => target.frame());
          if (k === 'physicalSummary' || k === 'behavior') return () => time('summaries', () => (target[k] as () => unknown).call(target));
          if (k === 'dispose') return () => time('dispose', () => target.dispose());
          return typeof v === 'function' ? (v as (...x: unknown[]) => unknown).bind(target) : v;
        },
      }) as Simulation;
    },
  };
}

await realRuntimeDeps.initPhysics();
const load0 = os.loadavg();
const phys = await benchmarkPhysics(5);
console.log(`physics micro-bench (6-part car): ${Math.round(phys.stepsPerSecond)} steps/s, build ${phys.buildMs.toFixed(2)} ms`);

const rows: Record<string, unknown>[] = [];
for (const id of ids) {
  const spec = await loadChallenge(id);
  const ctx = contextFor(spec, evalSeedFor(1));
  const rng = new Rng(12345);
  const genomes = Array.from({ length: n }, () => genomeOps.random(ctx, rng));
  evaluateGenome(realRuntimeDeps, spec, genomes[0], { seed: 1 }); // warm-up (JIT, WASM)
  let steps = 0, ms = 0, valid = 0, stepsValid = 0, msValid = 0, parts = 0;
  const t0 = performance.now();
  for (const g of genomes) {
    const t = performance.now();
    const r = evaluateGenome(realRuntimeDeps, spec, g, { seed: 1 });
    const dt = performance.now() - t;
    steps += r.simSteps; ms += dt; parts += g.parts.length;
    if (r.valid) { valid++; stepsValid += r.simSteps; msValid += dt; }
  }
  const wall = performance.now() - t0;
  const row = {
    challenge: id, timestep: spec.simulation.timestep, simSeconds: spec.simulation.duration + spec.simulation.settleTime,
    genomes: n, meanParts: parts / n, validFraction: valid / n,
    stepsPerSecond: Math.round((steps / ms) * 1000), stepsPerSecondValidOnly: msValid ? Math.round((stepsValid / msValid) * 1000) : null,
    evalsPerSecond: Math.round((n / wall) * 1000 * 100) / 100, msPerEval: Math.round((wall / n) * 10) / 10,
  };
  if (profile) {
    const breakdown: Record<string, Record<string, number>> = {};
    for (const robust of [false, true]) {
      const T: Record<string, number> = {};
      const d = timedDeps(realRuntimeDeps, T);
      const stride = Math.max(1, Math.round(1 / (8 * spec.simulation.timestep)));
      const t1 = performance.now();
      for (const g of genomes) evaluateGenome(d, spec, g, { seed: 1, variation: robust ? 'all' : 0, record: true, recordStride: stride });
      const total = performance.now() - t1;
      T.other = total - Object.values(T).reduce((x, y) => x + y, 0);
      breakdown[robust ? 'robust' : 'nominal'] = Object.fromEntries(Object.entries(T).map(([k, v]) => [k, +((100 * v) / total).toFixed(1)]));
      console.log(`  ${robust ? 'robust ' : 'nominal'} ${(total / n).toFixed(1)} ms/eval: ${Object.entries(breakdown[robust ? 'robust' : 'nominal']).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}%`).join(', ')}`);
    }
    (row as Record<string, unknown>).profilePercent = breakdown;
  }
  rows.push(row);
  console.log(`${id.padEnd(14)} ${row.stepsPerSecond} steps/s  ${row.evalsPerSecond} evals/s  (${row.msPerEval} ms/eval, valid ${(row.validFraction * 100).toFixed(0)}%, mean parts ${row.meanParts.toFixed(1)})`);
}
const result = {
  command: `npx tsx scripts/bench.ts --genomes ${n} --challenges ${ids.join(',')} --out ${out}`,
  machine: { cpus: os.cpus().length, model: os.cpus()[0]?.model ?? '?', node: process.version, loadavgBefore: load0.map((x) => +x.toFixed(2)), loadavgAfter: os.loadavg().map((x) => +x.toFixed(2)) },
  note: 'Single thread. The VM is shared with other processes; loadavg shows how contended it was. Evaluations in a browser use one Rapier instance per worker, so aggregate throughput scales with worker count up to the core count.',
  physicsMicroBench: { stepsPerSecond: Math.round(phys.stepsPerSecond), buildMs: +phys.buildMs.toFixed(3), sims: phys.sims, steps: phys.steps },
  challenges: rows,
};
writeFileSync(out, JSON.stringify(result, null, 1));
console.log(`→ ${out}`);
