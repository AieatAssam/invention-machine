import { createSimulation } from '../../src/physics';
import { resolveChallenge } from '../../src/challenge';
import { SEED_CHALLENGES } from '../../src/challenges/seed';
import { ready, evalG } from './helpers';
import { readFileSync } from 'node:fs';
async function main() {
  await ready();
  const s = resolveChallenge(SEED_CHALLENGES.find((c) => c.id === 'sprint')!, { seed: 1, variationIndex: 0 });
  const spec = { ...s, simulation: { ...s.simulation, duration: 3 } };
  const g = JSON.parse(readFileSync(new URL('./fixtures/power-cap-overshoot.genome.json', import.meta.url), 'utf8'));
  const r = evalG(spec, g);
  console.log('valid', r.valid, 'integrity', r.integrity, 'peakPower', r.physical.peakPower, 'maxPower', spec.build.limits.maxPower, 'settle', spec.simulation.settleTime, 'dt', spec.simulation.timestep);
  const sim: any = createSimulation(spec, g, { seed: 1 });
  let k = 0;
  const verbose = !!process.env.V;
  while (!sim.done) {
    const ok = sim.step();
    const p = sim.probe;
    const E = sim.totalEnergy();
    const x = E - (sim.eAllowed + sim.energyUsed + sim.eInputs);
    if (verbose || k % 10 === 0 || !ok || p.measure('power') > 1500) console.log(`k=${k} t=${p.time.toFixed(3)} E=${E.toFixed(1)} excess=${x.toFixed(1)} KE=${p.measure('kineticEnergy').toFixed(1)} PE=${p.measure('potentialEnergy').toFixed(1)} el=${p.measure('elasticEnergy').toFixed(1)} P=${p.measure('power').toFixed(0)} used=${sim.energyUsed.toFixed(1)} eS=${sim.eSteps} maxPen=${p.measure('maxPenetration').toFixed(3)}`);
    if (!ok) break;
    k++;
  }
  console.log('integrity', sim.integrity);
}
main();
