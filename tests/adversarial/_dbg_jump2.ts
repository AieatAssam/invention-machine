import { Rng } from '../../src/core';
import { createSimulation } from '../../src/physics';
import { genomeOps } from '../../src/genome';
import { ready, ctxOf } from './helpers';
import { starvedSprint, sealedSprint } from './impossible';
import { writeFileSync } from 'node:fs';
(async () => {
  await ready();
  const spec = process.env.SP === 'sealed' ? sealedSprint() : starvedSprint();
  const ctx = ctxOf(spec); const rng = new Rng(5);
  let cnt = 0;
  for (let i = 0; i < 300; i++) {
    let g = genomeOps.random(ctx, rng);
    for (let k = rng.int(0, 4); k > 0; k--) g = genomeOps.mutate(g, ctx, rng, 0.8);
    const sim: any = createSimulation(spec, g, { seed: 0 });
    let prevE: number | null = null, prevUsed = 0, worst = 0, wk = -1, info = '';
    const hist: string[] = [];
    while (!sim.done) {
      if (!sim.step()) break;
      const p = sim.probe;
      const E = p.measure('kineticEnergy') + p.measure('potentialEnergy') + p.measure('elasticEnergy');
      const used = p.measure('energyUsed');
      const line = `t=${p.time.toFixed(3)} E=${E.toFixed(1)} KE=${p.measure('kineticEnergy').toFixed(1)} PE=${p.measure('potentialEnergy').toFixed(1)} el=${p.measure('elasticEnergy').toFixed(1)} used=${used.toFixed(1)} tot=${sim.totalEnergy().toFixed(1)} pen=${p.measure('maxPenetration').toFixed(3)} brk=${p.measure('brokenJoints')} pred=${sim.predDist.toFixed(3)}`;
      hist.push(line);
      if (prevE !== null && E - prevE - (used - prevUsed) > worst) { worst = E - prevE - (used - prevUsed); wk = hist.length - 1; }
      prevE = E; prevUsed = used;
    }
    if (!sim.integrity.length && worst > 100 && cnt < 3) {
      cnt++;
      console.log(`#${i} worst ${worst.toFixed(1)} parts ${g.parts.length} joints ${g.joints.map((j: any) => j.kind + (j.motor ? '*' : '')).join(',')} gears ${g.gears.length}`);
      console.log(hist.slice(Math.max(0, wk - 3), wk + 3).join('\n'));
      writeFileSync(`/tmp/claude-0/s/606538278241/scratchpad/jump-${i}.json`, JSON.stringify(g));
    }
    sim.dispose();
  }
})();
