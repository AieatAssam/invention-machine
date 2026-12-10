import { Rng, type ChallengeSpec } from '../../src/core';
import { createSimulation } from '../../src/physics';
import { genomeOps } from '../../src/genome';
import { resolveChallenge } from '../../src/challenge';
import { SEED_CHALLENGES } from '../../src/challenges/seed';
import { ALL_CHALLENGES } from '../../src/challenges';
import { ready, ctxOf } from './helpers';
async function main() {
  await ready();
  const ids = (process.argv[2] ?? 'sprint').split(',');
  const N = Number(process.argv[3] ?? 150);
  for (const id of ids) {
    const s0 = ALL_CHALLENGES.find((c) => c.id === id)!;
    const s = resolveChallenge(s0, { seed: 1, variationIndex: 0 });
    const spec: ChallengeSpec = { ...s, simulation: { ...s.simulation, duration: Math.min(s.simulation.duration, 4) } };
    const maxP = spec.build.limits.maxPower ?? 1500;
    if (!spec.build.limits.maxPower) spec.build.limits = { ...spec.build.limits, maxPower: maxP };
    const ctx = ctxOf(spec); const rng = new Rng(77);
    let worst = 0, worstI = -1, over5 = 0, over15 = 0, steps = 0, valid = 0; const ratios: number[] = [];
    for (let i = 0; i < N; i++) {
      let g = genomeOps.random(ctx, rng);
      for (let k = rng.int(0, 3); k > 0; k--) g = genomeOps.mutate(g, ctx, rng, 0.9);
      const sim = createSimulation(spec, g, { seed: 1 });
      let pk = 0, o5 = 0, o15 = 0, st = 0;
      while (!sim.done) { if (!sim.step()) break; if (sim.time > 0) { st++; const p = sim.probe.measure('power'); pk = Math.max(pk, p); if (p > 1.05 * maxP) o5++; if (p > 1.15 * maxP) o15++; } }
      const ok = sim.integrity.length === 0; sim.dispose();
      if (!ok) continue;
      valid++; steps += st; over5 += o5; over15 += o15; ratios.push(pk / maxP);
      if (pk / maxP > worst) { worst = pk / maxP; worstI = i; }
    }
    ratios.sort((a, b) => b - a);
    console.log(`${id}: maxPower ${maxP}, valid ${valid}/${N}, worst ${worst.toFixed(3)} (#${worstI}), top5 ${ratios.slice(0, 5).map((r) => r.toFixed(2)).join(',')}, steps>1.05: ${over5}/${steps}, >1.15: ${over15}`);
  }
}
main();
