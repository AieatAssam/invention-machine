import { expect, it } from 'vitest';
import { benchmarkPhysics } from './bench';

it('benchmark: 6-part motorised car runs fast enough', async () => {
  await benchmarkPhysics(1); // warm-up (JIT)
  const r = await benchmarkPhysics(5);
  console.log(`[physics bench] ${r.stepsPerSecond.toFixed(0)} steps/s, ${(1e6 / r.stepsPerSecond).toFixed(1)} µs/step, build ${r.buildMs.toFixed(2)} ms/sim over ${r.steps} steps`);
  expect(r.steps).toBe(5 * (60 + 2400));
  expect(r.stepsPerSecond).toBeGreaterThan(2000); // generous floor for slow CI machines
});
