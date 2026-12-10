import { initPhysics, createSimulation } from './index';
import type { ChallengeSpec } from '../core';
import { challenge } from './test-fixtures';
(async () => {
  await initPhysics();
  for (const [v, w, dt] of [[3, -9, 1 / 60], [3, 9, 1 / 60], [2, -15, 1 / 60], [5, -20, 1 / 60], [5, -30, 1 / 120], [10, -40, 1 / 240], [6, 0, 1/60]] as const) {
    let worst = -Infinity;
    for (let y0 = 1.5; y0 <= 2.5; y0 += 0.05) for (const x0 of [0.9, 1.0, 1.1]) {
      const spec: ChallengeSpec = challenge({
        world: { bounds: { min: { x: -10, y: -10 }, max: { x: 10, y: 10 } }, gravity: { x: 0, y: 0 } },
        terrain: [{ id: 'wall', shape: { type: 'box', width: 1, height: 6 }, pose: { x: 2.5, y: 2, angle: 0 }, material: 'ground' }],
        objects: [{ id: 'p', body: 'dynamic', material: 'box', shapes: [{ type: 'box', width: 0.7, height: 0.5 }], pose: { x: x0, y: y0, angle: 0 }, velocity: { x: v, y: 0, angular: w } } as any],
        simulation: { duration: 0.6, timestep: dt, settleTime: 0 },
      });
      const sim: any = createSimulation(spec, null, { seed: 1 });
      while (!sim.done) { if (!sim.step()) break; const b = sim.probe.bounds('object:p'); if (b) worst = Math.max(worst, b[2]); }
      sim.dispose();
    }
    console.log(v, w, dt.toFixed(4), 'worst maxX', worst.toFixed(4));
  }
})();
