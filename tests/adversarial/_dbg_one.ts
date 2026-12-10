import { createSimulation } from '../../src/physics';
import { ready } from './helpers';
import { sealedSprint } from './impossible';
import { readFileSync } from 'node:fs';
async function main() {
  await ready();
  const g = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const sim: any = createSimulation(sealedSprint(), g, { seed: 0 });
  let mx = -1e9;
  while (!sim.done) { if (!sim.step()) break; if (sim.probe.time >= 0) mx = Math.max(mx, sim.probe.measure('maxX')); }
  console.log(`maxX=${mx.toFixed(4)} maxPen=${sim.probe.measure('maxPenetration').toFixed(4)} integrity=${sim.integrity}`);
}
main();
