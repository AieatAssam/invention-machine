import { createSimulation } from '../../src/physics';
import { ready } from './helpers';
import { starvedSprint } from './impossible';
import { readFileSync } from 'node:fs';
(async () => {
  await ready();
  const g = JSON.parse(readFileSync(new URL('./fixtures/energy-spike-starved-sprint.genome.json', import.meta.url), 'utf8'));
  const sim: any = createSimulation(starvedSprint(), g, { seed: 0 });
  const A = { x: 0, y: 0 }, B = { x: 0, y: 0 };
  for (let k = 0; k < 44; k++) {
    sim.step();
    if (k < 39) continue;
    const js = sim.joints.map((j: any) => { sim.anchorWorld(j.a, j.ax, j.ay, A); sim.anchorWorld(j.b, j.bx, j.by, B); const d = Math.hypot(B.x - A.x, B.y - A.y); return `${j.kind[0]}${j.a}-${j.b}:${(j.kind === 'distance' ? d - j.length : d).toFixed(4)}${j.kind === 'weld' ? '/' + (((sim.pa[j.b] - sim.pa[j.a]) - (j.refAngle ?? 0))).toFixed(3) : ''}`; });
    const touch = [] as string[];
    for (let b = 0; b < sim.nParts; b++) touch.push(`${b}:${sim.bodies[b].touchOthers.join('/')}|${sim.bodies[b].touchForces.map((f: number) => f.toFixed(0)).join('/')}`);
    console.log(`k=${k} KE=${sim.machineKinetic().toFixed(1)} pred=${sim.predDist.toFixed(3)}\n  joints ${js.join(' ')}\n  touch ${touch.join(' ')}`);
  }
})();
