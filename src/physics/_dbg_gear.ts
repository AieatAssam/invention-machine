
import { initPhysics, createSimulation } from './index';
import { Rng, type ChallengeSpec, type JointGene, type PartGene } from '../core';
import { challenge, genome, plate, wheel, revolute } from './test-fixtures';

const gear = (id: string, x: number, y: number, radius: number, o: Partial<PartGene> = {}): PartGene =>
  ({ id, kind: 'gear', x, y, radius, teeth: 20, angle: 0, density: 100, friction: 0.8, restitution: 0, layer: 0, ...o } as PartGene);
const motor = (maxTorque: number, maxSpeed: number) => ({ motor: { mode: 'velocity' as const, maxTorque, maxSpeed, controller: 'c' } } as Partial<JointGene>);
const flat = (limits: Partial<ChallengeSpec['build']['limits']>) => challenge({ simulation: { duration: 3, timestep: 1 / 60, settleTime: Number(process.env.SETTLE ?? 0.2) } }, limits);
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
  for (const seed of [11, 12, 13]) {
    const rng = new Rng(seed);
    let W = 0, MC = 0; let worst = 0, over = 0, steps = 0, valid = 0; const det: string[] = [];
    for (let i = 0; i < 30; i++) {
      const { spec, g, maxPower } = gearTrain(rng);
      const sim = createSimulation(spec, g, { seed: i });
      let pk = 0, pkT = 0, prevP = 0, pre = 0; const hist: number[] = []; let wmax = 0, consec = 0, maxConsec = 0;
      while (!sim.done) { if (!sim.step()) break; if (sim.time > 0) { steps++; const p = sim.probe.measure('power'); if (p > pk) { pk = p; pkT = sim.time; pre = prevP; } prevP = p; if (p > 1.05 * maxPower) over++; hist.push(p); if (hist.length >= 6) { let a = 0; for (let q = hist.length - 6; q < hist.length; q++) a += hist[q]; wmax = Math.max(wmax, a / 6 / maxPower); } if (p > 1.05 * maxPower) { consec++; maxConsec = Math.max(maxConsec, consec); } else consec = 0; } }
      const ok = sim.integrity.length === 0; sim.dispose();
      if (!ok) continue; valid++;
      if (pk / maxPower > 1.05) det.push(`#${i} ${(pk / maxPower).toFixed(2)}@${pkT.toFixed(3)} prev ${(pre / maxPower).toFixed(2)}`);
      worst = Math.max(worst, pk / maxPower); W = Math.max(W, wmax); MC = Math.max(MC, maxConsec);
    }
    console.log(`rng ${seed}: win0.1s ${W.toFixed(3)} maxConsec ${MC} valid ${valid}/30 worst ${worst.toFixed(3)} over>5% ${over}/${steps} ${det.join('; ')}`);
  }
})();
