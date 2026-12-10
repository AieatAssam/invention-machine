import { createSimulation } from '../../src/physics';
import { ready } from './helpers';
import { starvedSprint } from './impossible';
import { readFileSync } from 'node:fs';
(async () => {
  await ready();
  const g = JSON.parse(readFileSync(process.env.GF ?? new URL('./fixtures/energy-spike-starved-sprint.genome.json', import.meta.url), 'utf8'));
  const sim: any = createSimulation(starvedSprint(), g, { seed: 0 });
  let prevE: number | null = null, prevUsed = 0, worstJump = 0, k = 0;
  const rows: string[] = [];
  while (!sim.done) {
    if (!sim.step()) break;
    const p = sim.probe;
    const E = p.measure('kineticEnergy') + p.measure('potentialEnergy') + p.measure('elasticEnergy');
    const used = p.measure('energyUsed');
    const jump = prevE === null ? 0 : E - prevE - (used - prevUsed);
    if (jump > worstJump) worstJump = jump;
    rows.push(`k=${k} t=${p.time.toFixed(3)} E=${E.toFixed(1)} jump=${jump.toFixed(1)} KE=${p.measure('kineticEnergy').toFixed(1)} used=${used.toFixed(1)} pen=${p.measure('maxPenetration').toFixed(3)} pred=${sim.predDist.toFixed(3)} totE=${sim.totalEnergy().toFixed(1)}`);
    prevE = E; prevUsed = used; k++;
  }
  console.log('worstJump', worstJump.toFixed(1), 'integrity', sim.integrity);
  const idx = rows.findIndex((r) => Number(r.split("jump=")[1].split(" ")[0]) > 20);
  console.log(rows.slice(Math.max(0, idx - 5), idx + 6).join('\n'));
})();
(async () => {
  await ready();
  const g = JSON.parse(readFileSync(process.env.GF ?? new URL('./fixtures/energy-spike-starved-sprint.genome.json', import.meta.url), 'utf8'));
  const sim: any = createSimulation(starvedSprint(), g, { seed: 0 });
  for (let k = 0; k < 44; k++) {
    sim.step();
    if (k < 39) continue;
    const parts: string[] = [];
    for (let b = 0; b < sim.nParts; b++) { const ke = 0.5 * sim.m[b] * (sim.vx[b] ** 2 + sim.vy[b] ** 2) + 0.5 * sim.I[b] * sim.w[b] ** 2; parts.push(`${b}:ke=${ke.toFixed(1)} y=${sim.py[b].toFixed(3)} v=(${sim.vx[b].toFixed(2)},${sim.vy[b].toFixed(2)}) w=${sim.w[b].toFixed(2)} n=${sim.bodies[b].touchOthers.length}`); }
    console.log(`k=${k}\n  ${parts.join('\n  ')}`);
  }
})();
