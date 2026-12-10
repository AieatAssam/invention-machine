import { createSimulation } from '../../src/physics';
import { ready, plate, beam, genome, weld, revolute, sandbox } from './helpers';
(async () => {
  await ready();
  const spec = sandbox({});
  for (const ov of [0.02, 0.05, 0.2, 0.5]) {
    const g = genome([
      plate('a', -0.5 + ov / 2, 0, 1, 1, { density: 2000 }), plate('b', 0.5 - ov / 2, 0, 1, 1, { density: 2000 }),
      beam('link', 0, 0.45, 1.2, 0.08, { layer: 1 }),
    ], [weld('w1', 'link', 'a', { x: -0.5 + ov / 2, y: 0 }, { x: 0, y: 0.45 }), revolute('w2', 'link', 'b', { x: 0.5 - ov / 2, y: 0 }, { x: 0, y: 0.45 })]);
    const sim: any = createSimulation(spec, g, { seed: 1 });
    let maxFree = -Infinity, tmax = 0;
    while (!sim.done) { if (!sim.step()) break; const p = sim.probe; const e = p.measure('kineticEnergy') + p.measure('elasticEnergy') - p.measure('energyUsed'); if (e > maxFree) { maxFree = e; tmax = p.time; } }
    console.log(ov, 'maxFree', maxFree.toFixed(3), '@', tmax.toFixed(3), sim.integrity, 'pen', sim.probe.measure('maxPenetration').toFixed(3));
  }
})();
