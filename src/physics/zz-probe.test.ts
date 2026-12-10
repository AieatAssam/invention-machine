import { beforeAll, it } from 'vitest';
import { initPhysics, createSimulation } from './index';
import type { ChallengeSpec } from '../core';
import { challenge } from './test-fixtures';
beforeAll(async () => { await initPhysics(); });
it('probe', () => {
  for (const [fc, k, d, F] of [[9, 100, 4, 0], [9, 100, 0, 0], [9, 0, 4, 5], [9, 0, 0, 5], [20, 100, 4, 0], [100, 100, 4, 0]]) {
    const spec = challenge({
      world: { bounds: { min: { x: -50, y: -50 }, max: { x: 50, y: 50 } }, gravity: { x: 0, y: 0 } }, terrain: [],
      objects: [{ id: 'bolt', body: 'dynamic', material: 'box', mass: 2, shapes: [{ type: 'box', width: 0.3, height: 0.2 }], pose: { x: 0, y: 1, angle: 0 } }],
      joints: [{ id: 'slide', kind: 'prismatic', a: 'ground', b: 'bolt', anchorA: { x: 0, y: 1 }, anchorB: { x: 0, y: 0 }, axis: { x: 1, y: 0 }, stiffness: k, damping: d, rest: 0.05, load: { coulomb: fc }, ...(F ? { drive: { speed: 1000, maxTorque: F } } : {}) }],
    } as Partial<ChallengeSpec>);
    spec.simulation = { ...spec.simulation, duration: 3, timestep: 1 / 120, settleTime: 0 };
    const sim = createSimulation(spec, null, { seed: 1 });
    const qs: string[] = [];
    for (let i = 0; i < 240; i++) { sim.step(); if (i % 40 === 0 || i < 4) qs.push(sim.probe.jointPosition('slide').toExponential(2) + '/' + sim.probe.jointSpeed('slide').toExponential(2)); }
    process.stderr.write(`${fc} ${k} ${d} ${F}: ${qs.join(' ')}\n`);
    sim.dispose();
  }
});
