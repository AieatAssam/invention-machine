import { it } from 'vitest';
import { benchmarkPhysics } from './bench';
import { PhysicsSimulation } from './simulation';
it('bench', async () => {
  await benchmarkPhysics(1);
  const P = PhysicsSimulation.prototype as any;
  const names = ['readState','updateJointCoords','accountMotors','contactPass','computeReactions','checkIntegrity','applyMotors','applyGears','flushImpulses','evalSensors','applyEnvironment','updateFragile','updateMeasures','computeMachineCom'];
  const acc: Record<string, number> = {};
  for (const n of names) { const f = P[n]; acc[n]=0; P[n] = function(...a: any[]) { const t=performance.now(); const r=f.apply(this,a); acc[n]+=performance.now()-t; return r; }; }
  const { World } = await import('@dimforge/rapier2d-compat');
  const st = (World.prototype as any).step; acc.worldStep = 0;
  (World.prototype as any).step = function(...a: any[]) { const t=performance.now(); const r=st.apply(this,a); acc.worldStep+=performance.now()-t; return r; };
  console.log(await benchmarkPhysics(5));
  console.log(acc);
});
