/**
 * tuning-table — before/after table for docs/EVOLUTION.md §F from the
 * tuned-*.runs.jsonl (current defaults: GA vs random) and before-*.runs.jsonl
 * (GA with the old default values — pop 48, speciation — on the same, fixed
 * engine) result files. Pure post-processing.
 *
 *   npx tsx scripts/experiments/tuning-table.ts
 */
import { existsSync } from 'node:fs';
import { mannWhitneyU, mean, median, std } from '../../src/evolution';
import { readCells } from './lib';

const D = 'docs/experiments';
const rows: string[] = [
  '| challenge (budget) | configuration | seeds | final best mean ± sd | median | wins vs random (same seed) | vs random: p (MWU) | A12 vs random |',
  '|---|---|---|---|---|---|---|---|',
];
const f3 = (x: number) => x.toFixed(3);
for (const [tag, ch] of [['sprint', 'sprint'], ['crate-lift', 'crate-lift'], ['sort-mass', 'handling-sort-mass'], ['stairs', 'loco-stairs']] as const) {
  const tuned = [...readCells(`${D}/tuned-${tag}.runs.jsonl`).values()].filter((c) => c.challenge === ch);
  const before = existsSync(`${D}/before-${tag}.runs.jsonl`) ? [...readCells(`${D}/before-${tag}.runs.jsonl`).values()].filter((c) => c.challenge === ch && c.algorithm === 'ga') : [];
  const bySeed = (cs: typeof tuned, al: string) => cs.filter((c) => c.algorithm === al).sort((a, b) => a.seed - b.seed);
  const rnd = bySeed(tuned, 'random');
  const budget = rnd[0]?.budget;
  const rf = rnd.map((c) => c.finalBest);
  const line = (label: string, cs: typeof tuned) => {
    if (!cs.length) return;
    const f = cs.map((c) => c.finalBest);
    const wins = cs.filter((c) => { const r = rnd.find((x) => x.seed === c.seed); return r && c.finalBest > r.finalBest; }).length;
    const t = label === 'random search' ? null : mannWhitneyU(f, rf);
    rows.push(`| ${ch} (${budget}) | ${label} | ${cs.length} | ${f3(mean(f))} ± ${f3(std(f, true))} | ${f3(median(f))} | ${t ? `${wins}/${cs.length}` : '—'} | ${t ? (t.p < 0.001 ? t.p.toExponential(1) : t.p.toFixed(3)) : '—'} | ${t ? t.a12.toFixed(2) : '—'} |`);
  };
  line('GA A: pop 48, speciation on (the old default values)', before);
  line('GA B: pop 32, speciation off', bySeed(tuned, 'ga'));
  line('random search', rnd);
}
console.log(rows.join('\n'));
