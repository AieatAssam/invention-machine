import { beforeAll, it } from 'vitest';
import { initPhysics, createSimulation } from './index';
import type { ChallengeSpec } from '../core';
import { challenge } from './test-fixtures';
beforeAll(async () => { await initPhysics(); });
it('probe', () => {
  for (const [fc, g] of [[5.5, -9.81], [100, -9.81], [0, -9.81]]) {
    const spec = challenge({
      world: { bounds: { min: { x: -50, y: -50 }, max: { x: 50, y: 50 } }, gravity: { x: 0, y: g } },
      terrain: [],
      objects: [{ id: 'arm', body: 'dynamic', material: 'box', mass: 1, shapes: [{ type: 'box', width: 1, height: 0.05 }], pose: { x: 0.5, y: 2, angle: 0 } }],
      joints: [{ id: 'pin', kind: 'revolute', a: 'ground', b: 'arm', anchorA: { x: 0, y: 2 }, anchorB: { x: -0.5, y: 0 }, load: { coulomb: fc } }],
    } as Partial<ChallengeSpec>);
    spec.simulation = { ...spec.simulation, duration: 3, timestep: 1 / 120, settleTime: 0 };
    const sim = createSimulation(spec, null, { seed: 1 });
    const qs: string[] = [];
    for (let i = 0; i < 240; i++) { sim.step(); if (i % 40 === 0 || i < 3) qs.push(sim.probe.jointPosition('pin').toExponential(2) + '/' + sim.probe.jointSpeed('pin').toExponential(2)); }
    process.stderr.write(`${fc} ${g} ${qs.join(' ')} ${JSON.stringify(sim.integrity)}\n`);
    sim.dispose();
  }
});
