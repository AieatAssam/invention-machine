import { benchmarkPhysics } from '../../src/physics/bench';
(async () => { for (let i = 0; i < 3; i++) { const r = await benchmarkPhysics(5); console.log(r.stepsPerSecond.toFixed(0), 'steps/s'); } })();
