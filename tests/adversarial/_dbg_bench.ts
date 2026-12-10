import { benchmarkPhysics } from '../../src/physics/bench';
import { Rng } from '../../src/core';
import { genomeOps } from '../../src/genome';
import { ALL_CHALLENGES } from '../../src/challenges';
import { ready, ctxOf, evalG } from './helpers';
(async () => {
  await ready();
  await benchmarkPhysics(1);
  let c0 = process.cpuUsage();
  const r = await benchmarkPhysics(5);
  let c1 = process.cpuUsage(c0);
  const benchCpu = c1.user / 1000;
  c0 = process.cpuUsage();
  for (const id of ['sprint', 'loco-stairs', 'civil-cantilever']) {
    const spec = ALL_CHALLENGES.find((c) => c.id === id)!; const ctx = ctxOf(spec); const rng = new Rng(3);
    for (let i = 0; i < 12; i++) evalG(spec, genomeOps.random(ctx, rng), { seed: i });
  }
  c1 = process.cpuUsage(c0);
  console.log(`bench ${r.steps} steps cpu ${benchCpu.toFixed(0)} ms (${(r.steps / benchCpu * 1000).toFixed(0)} steps/cpu-s); 36 evals cpu ${(c1.user / 1000).toFixed(0)} ms`);
})();
