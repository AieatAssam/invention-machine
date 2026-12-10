import { it } from 'vitest';
import { initPhysics, createSimulation } from './index';
import { challenge, genome, weight, plate, run } from './test-fixtures';
import type { JointGene } from '../core';
it('dbg', async () => {
  await initPhysics();
  const spec = challenge({ world: { bounds: { min: { x: -50, y: -50 }, max: { x: 50, y: 50 } }, gravity: { x: 0, y: 0 } }, terrain: [], mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 0 } }] });
  spec.build.limits.allowPreload = true;
  const g = genome([weight('w', 1.2, 0, 0.2, { density: 1000 })], [{ id: 's', kind: 'spring', a: { mount: 'm' }, b: { part: 'w' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, restLength: 1, stiffness: 400, damping: 0 }]);
  const sim: any = createSimulation(spec, g, { seed: 1 });
  console.log(sim.integrity, sim.invalidReason);
  for (let i = 0; i < 720; i++) { sim.step(); if (i % 60 == 0) console.log(sim.time.toFixed(3), sim.probe.kinematics('part:w').x, sim.integrity); }
  const s2 = challenge({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 1 } }] }, { maxPower: 300 });
  s2.build.envelope = { min: { x: -5, y: 0 }, max: { x: 5, y: 10 } };
  const g2 = genome([plate('car', 0, 1, 0.5, 0.5, { density: 200 })], [{ id: 'slide', kind: 'prismatic', a: { mount: 'm' }, b: { part: 'car' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, axis: { x: 0, y: 1 }, limits: [-0.5, 5], motor: { mode: 'velocity', maxTorque: 2000, maxSpeed: 2, controller: 'c' } } as JointGene], { controllers: [{ id: 'c', kind: 'constant', value: 1 }] });
  const s = createSimulation(s2, g2, { seed: 1 });
  for (let i = 0; i < 40; i++) { s.step(); console.log(i, s.probe.measure('power').toFixed(1), s.frame().jointState[1].toFixed(1), s.probe.jointSpeed('slide').toFixed(4)); }
});
