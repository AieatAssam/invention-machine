import { Rng } from '../../src/core';
import { genomeOps } from '../../src/genome';
import { ALL_CHALLENGES } from '../../src/challenges';
import { ready, ctxOf, evalG } from './helpers';
async function main() {
  await ready();
  const ids = (process.argv[2] ?? 'sprint,loco-stairs,civil-cantilever,crate-lift,gap-bridge').split(',');
  const N = Number(process.argv[3] ?? 60);
  let totalMs = 0;
  for (const id of ids) {
    const spec = ALL_CHALLENGES.find((c) => c.id === id)!;
    const rng = new Rng(7);
    const ctx = ctxOf(spec);
    let valid = 0, fit = 0; const flags: Record<string, number> = {};
    const t0 = performance.now();
    for (let i = 0; i < N; i++) {
      let g = genomeOps.random(ctx, rng);
      for (let k = 0; k < (i % 4); k++) g = genomeOps.mutate(g, ctx, rng, 0.6);
      const r = evalG(spec, g, { seed: i });
      if (r.valid) { valid++; fit += r.score.fitness; }
      for (const f of r.integrity ?? []) flags[f] = (flags[f] ?? 0) + 1;
    }
    const ms = performance.now() - t0; totalMs += ms;
    console.log(`${id}: valid ${valid}/${N}, meanFit ${(fit / Math.max(1, valid)).toFixed(3)}, flags ${JSON.stringify(flags)}, ${ms.toFixed(0)} ms`);
  }
  console.log(`total ${totalMs.toFixed(0)} ms`);
}
main();
