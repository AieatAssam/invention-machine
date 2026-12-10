
import { initPhysics, createSimulation } from './index';
import { Rng, type ChallengeSpec, type JointGene, type PartGene } from '../core';
import { challenge, genome, plate, wheel, revolute } from './test-fixtures';

const gear = (id: string, x: number, y: number, radius: number, o: Partial<PartGene> = {}): PartGene =>
  ({ id, kind: 'gear', x, y, radius, teeth: 20, angle: 0, density: 100, friction: 0.8, restitution: 0, layer: 0, ...o } as PartGene);
const motor = (maxTorque: number, maxSpeed: number) => ({ motor: { mode: 'velocity' as const, maxTorque, maxSpeed, controller: 'c' } } as Partial<JointGene>);
const flat = (limits: Partial<ChallengeSpec['build']['limits']>) => challenge({ simulation: { duration: 3, timestep: 1 / 60, settleTime: 0.2 } }, limits);
const gearTrain = (rng: Rng) => {
  const maxPower = rng.range(50, 600), energyBudget = rng.range(20, 400);
  const spec = flat({ maxPower, energyBudget });
  const r1 = rng.range(0.25, 0.5), r2 = rng.range(0.25, 0.5), sg = rng.next() < 0.5 ? 1 : -1;
  const g = genome([
    plate('c', 0, 1.2, 2, 0.3, { density: rng.range(30, 300) }),
    wheel('wl', -0.8, 0.55, r1, { layer: 1, density: rng.range(50, 800) }), wheel('wr', 0.8, 0.55, r2, { layer: 2, density: rng.range(50, 800) }),
    gear('g', 0, 1.2, 0.2, { layer: 3 }),
  ], [
    revolute('j1', 'c', 'wl', -0.8, -0.65, 0, 0, motor(rng.range(50, 600), rng.range(3, 30))),
    revolute('j2', 'c', 'wr', 0.8, -0.65, 0, 0, motor(rng.range(50, 600), rng.range(3, 30))),
    revolute('j3', 'c', 'g', 0, 0, 0, 0, motor(rng.range(50, 600), rng.range(3, 30))),
  ], {
    gears: [{ id: 'm1', jointA: 'j1', jointB: 'j3', ratio: (sg * r1) / 0.2 }, { id: 'm2', jointA: 'j3', jointB: 'j2', ratio: -0.2 / r2 }],
    controllers: [{ id: 'c', kind: 'oscillator', waveform: 'sine', amplitude: 1, frequency: rng.range(0.3, 2), phase: 0, offset: 0 }],
  });
  return { spec, g, maxPower };
};
(async () => { await initPhysics();
  const rng = new Rng(Number(process.env.RS ?? 13));
  const want = Number(process.env.IDX ?? 9);
  for (let i = 0; i <= want; i++) {
    const { spec, g, maxPower } = gearTrain(rng);
    if (i !== want) continue;
    const sim: any = createSimulation(spec, g, { seed: i });
    console.log('maxPower', maxPower, JSON.stringify(g.joints.map((j: any) => j.motor)), JSON.stringify(g.gears));
    let k = 0;
    while (!sim.done && k < sim.settleSteps + 8) {
      sim.step(); k++;
      if (sim.time <= 0) continue;
      const ms = sim.motorsById.map((ji: number) => { const j = sim.joints[ji], mo = j.motor; return `tau=${mo.tau.toFixed(1)} qd0=${mo.qd0.toFixed(3)} qd=${j.qd.toFixed(3)} aApp=${mo.aApplied.toFixed(3)} resid=${mo.resid.toFixed(3)} inv=${mo.inv.toFixed(3)} P=${mo.power.toFixed(0)}`; });
      console.log(`t=${sim.time.toFixed(3)} P=${sim.power.toFixed(0)} pPred=${sim.pPred.toFixed(0)} trust=${sim.powerTrust.toFixed(2)} scale=${sim.powerScale.toFixed(2)} ctrl=${Array.from(sim.ctrlValues).map((v: any) => v.toFixed(3))}\n   ${ms.join('\n   ')}`);
    }
  }
})();
