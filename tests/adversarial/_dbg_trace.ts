import { createSimulation } from '../../src/physics';
import { ready } from './helpers';
import { sealedSprint } from './impossible';
import { readFileSync } from 'node:fs';
async function main() {
  await ready();
  const g = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const sim: any = createSimulation(sealedSprint(), g, { seed: 0 });
  let k = 0;
  while (!sim.done) {
    if (!sim.step()) break;
    const p = sim.probe;
    const mx = p.measure('maxX');
    const line: string[] = [];
    for (let b = 0; b < sim.nParts; b++) {
      line.push(`b${b}: x=${sim.px[b].toFixed(3)} v=(${sim.vx[b].toFixed(2)},${sim.vy[b].toFixed(2)}) w=${sim.w[b].toFixed(2)} pen=${sim.penSteps[b]}`);
    }
    if (mx > 1.9 || k % 30 === 0) console.log(`k=${k} t=${p.time.toFixed(3)} maxX=${mx.toFixed(4)} maxPen=${p.measure('maxPenetration').toFixed(4)} E=${(p.measure('kineticEnergy')).toFixed(1)} P=${p.measure('power').toFixed(0)} | ${line.join(' | ')}`);
    k++;
  }
  console.log('integrity', sim.integrity, sim.invalidReason);
}
main();
