/**
 * robustness — Experiment E: generalisation gap of champions evolved under
 * nominal conditions vs champions evolved with robust evaluation (variation 'all').
 *
 *   npx tsx scripts/experiments/robustness.ts --nominal docs/experiments/main.runs.jsonl \
 *       --robust docs/experiments/robust.runs.jsonl --challenges sprint --algorithm ga \
 *       --heldout 5 --out docs/experiments/robustness.json
 *
 * Each champion is re-evaluated on HELD-OUT conditions: variation indices
 * 1..count−1 (randomised friction / gravity / masses / positions, see the
 * challenge's `variations`) under `--heldout` evaluation seeds never used in
 * training (hashString('heldout:k')). Reported per champion: nominal fitness
 * (variation 0), mean and worst held-out fitness; gap = nominal − held-out mean.
 * Disqualified/invalid conditions score 0 in the means and are counted separately.
 */
import { writeFileSync } from 'node:fs';
import { hashString } from '../../src/core';
import { mannWhitneyU, mean, std } from '../../src/evolution';
import { evaluateGenome } from '../../src/runtime';
import { realRuntimeDeps } from '../../src/runtime/deps.real';
import { loadChallenge, parseArgs, readCells, type CellResult } from './lib';

const a = parseArgs(process.argv.slice(2));
const nominalPath = a.get('nominal', 'docs/experiments/main.runs.jsonl') as string;
const robustPath = a.get('robust', 'docs/experiments/robust.runs.jsonl') as string;
const challenges = (a.get('challenges', 'sprint') as string).split(',');
const algorithm = a.get('algorithm', 'ga') as string;
const heldout = Number(a.get('heldout', '5'));
const out = a.get('out', 'docs/experiments/robustness.json') as string;
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

await realRuntimeDeps.initPhysics();
const nominalCells = readCells(nominalPath), robustCells = readCells(robustPath);
const result: Record<string, unknown> = {
  command: `npx tsx scripts/experiments/robustness.ts ${process.argv.slice(2).join(' ')}`,
  heldoutSeeds: Array.from({ length: heldout }, (_, k) => hashString(`heldout:${k + 1}`)),
};
for (const ch of challenges) {
  const spec = await loadChallenge(ch);
  const count = spec.variations.count;
  const score = async (c: CellResult) => {
    const g = c.champion!.genome;
    const nominal = evaluateGenome(realRuntimeDeps, spec, g, { seed: c.evalSeed, variation: 0 }).fitness;
    const test: number[] = [];
    for (let k = 1; k <= heldout; k++) for (let v = 1; v < count; v++) {
      test.push(evaluateGenome(realRuntimeDeps, spec, g, { seed: hashString(`heldout:${k}`), variation: v }).fitness);
    }
    // Disqualified / invalid conditions (fitness −10⁶) are scored 0 ("achieves nothing") so means stay interpretable; counted separately.
    const dq = test.filter((x) => x <= -1e5).length;
    const clipped = test.map((x) => Math.max(0, x));
    return {
      seed: c.seed, trainFitness: c.finalBest, nominal: r4(Math.max(0, nominal)), heldoutMean: r4(mean(clipped)), heldoutWorst: r4(Math.min(...clipped)),
      heldoutInvalidOrDisqualified: dq, gap: r4(Math.max(0, nominal) - mean(clipped)), sig: c.champion!.sig,
    };
  };
  const group = async (cells: Map<string, CellResult>) => {
    const rows = [];
    for (const c of [...cells.values()].filter((c) => c.challenge === ch && c.algorithm === algorithm && c.champion).sort((x, y) => x.seed - y.seed)) {
      rows.push(await score(c));
      console.log(`${ch} ${c.robust ? 'robust ' : 'nominal'} seed ${c.seed}: ${JSON.stringify(rows[rows.length - 1])}`);
    }
    return rows;
  };
  const nom = await group(nominalCells), rob = await group(robustCells);
  const summary = (rows: Awaited<ReturnType<typeof score>>[]) => ({
    n: rows.length,
    nominalMean: r4(mean(rows.map((r) => r.nominal))), disqualifiedConditions: rows.reduce((s, r) => s + r.heldoutInvalidOrDisqualified, 0), heldoutMean: r4(mean(rows.map((r) => r.heldoutMean))),
    heldoutStd: r4(std(rows.map((r) => r.heldoutMean), true)), heldoutWorstMean: r4(mean(rows.map((r) => r.heldoutWorst))),
    gapMean: r4(mean(rows.map((r) => r.gap))), gapStd: r4(std(rows.map((r) => r.gap), true)),
  });
  const t = mannWhitneyU(rob.map((r) => r.heldoutMean), nom.map((r) => r.heldoutMean));
  const tg = mannWhitneyU(rob.map((r) => r.gap), nom.map((r) => r.gap));
  result[ch] = {
    variations: spec.variations, testConditionsPerChampion: heldout * (count - 1),
    nominalTrained: { summary: summary(nom), champions: nom },
    robustTrained: { summary: summary(rob), champions: rob },
    heldoutMeanRobustVsNominal: { p: r4(t.p), a12: r4(t.a12) },
    gapRobustVsNominal: { p: r4(tg.p), a12: r4(tg.a12) },
  };
}
writeFileSync(out, JSON.stringify(result, null, 1));
console.log(`→ ${out}`);
