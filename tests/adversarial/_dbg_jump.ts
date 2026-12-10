import { Rng } from '../../src/core';
import { createSimulation } from '../../src/physics';
import { genomeOps } from '../../src/genome';
import { ready, ctxOf } from './helpers';
import { starvedSprint, sealedSprint } from './impossible';
(async () => {
  await ready();
  for (const spec of [starvedSprint(), sealedSprint()]) {
    const ctx = ctxOf(spec); const rng = new Rng(5);
    const jumps: number[] = []; let flagged = 0;
    for (let i = 0; i < 300; i++) {
      let g = genomeOps.random(ctx, rng);
      for (let k = rng.int(0, 4); k > 0; k--) g = genomeOps.mutate(g, ctx, rng, 0.8);
      const sim = createSimulation(spec, g, { seed: 0 });
      let prevE: number | null = null, prevUsed = 0, worst = 0;
      while (!sim.done) {
        if (!sim.step()) break;
        const p = sim.probe;
        const E = p.measure('kineticEnergy') + p.measure('potentialEnergy') + p.measure('elasticEnergy');
        const used = p.measure('energyUsed');
        if (prevE !== null) worst = Math.max(worst, E - prevE - (used - prevUsed));
        prevE = E; prevUsed = used;
      }
      if (sim.integrity.length) flagged++; else jumps.push(worst);
      sim.dispose();
    }
    jumps.sort((a, b) => b - a);
    const n20 = jumps.filter((j) => j > 20).length, n10 = jumps.filter((j) => j > 10).length;
    console.log(`${spec.id}: flagged ${flagged}, unflagged ${jumps.length}, >10J ${n10}, >20J ${n20}, top ${jumps.slice(0, 8).map((j) => j.toFixed(1)).join(',')}, median ${jumps[jumps.length >> 1].toFixed(2)}`);
  }
})();
