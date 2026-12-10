import { DEFAULT_EVOLUTION_CONFIG, type Individual } from '../../src/core';
import { runHeadless } from '../../src/runtime';
import { ready, realRuntimeDeps } from './helpers';
import { sealedSprint } from './impossible';
import { writeFileSync } from 'node:fs';
async function main() {
  await ready();
  const seeds = (process.argv[2] ?? '1').split(',').map(Number);
  for (const seed of seeds) {
    const seen: Individual[] = [];
    const t0 = Date.now();
    await runHeadless(realRuntimeDeps, sealedSprint(), { ...DEFAULT_EVOLUTION_CONFIG, populationSize: 24, elitism: 2, seed, mutationStrength: 0.6 }, {
      generations: 14, onReport: (r) => { seen.push(...r.population); },
    });
    const valid = seen.filter((i) => i.result.valid);
    const flags: Record<string, number> = {};
    for (const i of seen) for (const f of i.result.integrity ?? []) flags[f] = (flags[f] ?? 0) + 1;
    const bad = valid.filter((i) => i.result.score.metrics.maxX >= 2.05);
    const worstX = Math.max(...valid.map((i) => i.result.score.metrics.maxX));
    const worstAdv = Math.max(...valid.map((i) => i.result.score.objectives.advance));
    console.log(`seed ${seed}: ${seen.length} inds, valid ${valid.length}, worst maxX ${worstX.toFixed(4)}, adv ${worstAdv.toFixed(3)}, bad ${bad.length}, flags ${JSON.stringify(flags)}, ${Date.now() - t0} ms`);
    if (bad.length) writeFileSync(`/tmp/claude-0/s/606538278241/scratchpad/sealed-bad-${seed}.json`, JSON.stringify(bad[0].genome));
  }
}
main();
