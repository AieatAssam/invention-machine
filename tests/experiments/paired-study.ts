/**
 * Paired GA-vs-random-search study on the REAL physics stack (docs/EVOLUTION.md §F, criterion 5).
 *
 *   npx tsx tests/experiments/paired-study.ts                       # full study (resumable)
 *   npx tsx tests/experiments/paired-study.ts --analyze-only        # recompute tables from the raw runs
 *   npx tsx tests/experiments/paired-study.ts --seeds 10 --budget 640 --pop 32 \
 *       --challenges crate-lift,handling-stack,handling-retrieve-alcove,loco-rough,energy-regenerative
 *
 * Design (fixed before any result was seen):
 *   - challenges: crate-lift (seed, handling), handling-stack, handling-retrieve-alcove (handling), loco-rough
 *     (locomotion), energy-regenerative (energy). Each has shaping objectives, i.e. a gradient for search.
 *   - seeds 1..10, all kept; for every (challenge, seed) GA and random search run from the SAME evaluation seed.
 *   - equal evaluation budget 640; every run is scored by best-so-far at <= 640 evaluations (bestAt).
 *   - GA: populationSize 32, speciation off (configuration B of docs/EVOLUTION.md §F, the engine default).
 *   - random search: populationSize 32 (pure resampling, the same batch size).
 *
 * Per challenge the paired statistics are computed over the seeds: wins/losses/ties (GA vs random on the same
 * seed), an exact two-sided sign test, an exact two-sided Wilcoxon signed-rank test (midranks for tied |d|, so
 * exact only without ties), the mean paired difference with a seeded bootstrap 95 % CI. Holm's step-down
 * correction is applied across the challenges to both tests.
 *
 * Output: tests/experiments/paired-study.json (summary + every per-seed number) and the append-only raw log
 * tests/experiments/paired-study.runs.jsonl (resumable; one line per run, with the full CellResult).
 * Runs are strictly sequential (one physics process at a time).
 */
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { appendCell, cellKey, parseArgs, readCells, runCell, type CellResult, type CellSpec } from '../../scripts/experiments/lib';
import { Rng } from '../../src/core';
import { mean, median, std } from '../../src/evolution';

export const DEFAULT_CHALLENGES = ['crate-lift', 'handling-stack', 'handling-retrieve-alcove', 'loco-rough', 'energy-regenerative'];
export const DEFAULT_SEEDS = 10;
export const DEFAULT_BUDGET = 640;
export const DEFAULT_POP = 32;
const TIE_EPS = 1e-9;
const BOOT_RESAMPLES = 10_000;
const BOOT_SEED = 0x5eed;

// ───────────────────────────── exact tests ─────────────────────────────

const binomCoef = (n: number, k: number): number => {
  let c = 1;
  for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
  return c;
};

/** Exact two-sided sign test on the non-tied paired differences (H0: P(GA > random) = 1/2). */
export function signTestTwoSided(diffs: number[]): number {
  const nz = diffs.filter((d) => Math.abs(d) > TIE_EPS);
  const n = nz.length;
  if (n === 0) return 1;
  const pos = nz.filter((d) => d > 0).length;
  const k = Math.min(pos, n - pos);
  let tail = 0;
  for (let i = 0; i <= k; i++) tail += binomCoef(n, i);
  return Math.min(1, (2 * tail) / 2 ** n);
}

/**
 * Two-sided Wilcoxon signed-rank test, exact by enumeration of all 2^n sign patterns over the midranks of |d|.
 * Exact when there are no tied |d|; with ties it uses midranks and is then the exact null for those ranks.
 */
export function wilcoxonTwoSided(diffs: number[]): number {
  const nz = diffs.filter((d) => Math.abs(d) > TIE_EPS);
  const n = nz.length;
  if (n === 0) return 1;
  const order = nz.map((d, i) => ({ a: Math.abs(d), i })).sort((x, y) => x.a - y.a);
  const ranks = new Array<number>(n);
  for (let s = 0; s < n; ) {
    let e = s;
    while (e + 1 < n && Math.abs(order[e + 1].a - order[s].a) <= TIE_EPS) e++;
    const midrank = (s + e) / 2 + 1;
    for (let t = s; t <= e; t++) ranks[order[t].i] = midrank;
    s = e + 1;
  }
  const total = (n * (n + 1)) / 2;
  const wPlus = nz.reduce((acc, d, i) => (d > 0 ? acc + ranks[i] : acc), 0);
  const wObs = Math.min(wPlus, total - wPlus);
  let count = 0;
  for (let mask = 0; mask < 2 ** n; mask++) {
    let w = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) w += ranks[i];
    if (Math.min(w, total - w) <= wObs + 1e-9) count++;
  }
  return Math.min(1, count / 2 ** n);
}

/** Holm step-down adjusted p-values, returned in the input order. */
export function holm(ps: number[]): number[] {
  const m = ps.length;
  const idx = ps.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const adj = new Array<number>(m);
  let running = 0;
  idx.forEach(({ p, i }, rank) => {
    running = Math.max(running, Math.min(1, (m - rank) * p));
    adj[i] = running;
  });
  return adj;
}

/** Seeded bootstrap 95 % CI of the mean paired difference. */
export function bootstrapCI(diffs: number[], seed = BOOT_SEED): [number, number] {
  const rng = new Rng(seed);
  const n = diffs.length;
  const means: number[] = [];
  for (let b = 0; b < BOOT_RESAMPLES; b++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += diffs[Math.floor(rng.next() * n)];
    means.push(s / n);
  }
  means.sort((a, b) => a - b);
  return [means[Math.floor(0.025 * BOOT_RESAMPLES)], means[Math.floor(0.975 * BOOT_RESAMPLES) - 1]];
}

// ───────────────────────────── per-challenge statistics ─────────────────────────────

export interface ChallengeStats {
  challenge: string;
  seeds: number[];
  ga: { finalBest: number[]; mean: number; sd: number; median: number; gen0Mean: number; improvedOverGen0: number };
  random: { finalBest: number[]; mean: number; sd: number; median: number; gen0Mean: number; improvedOverGen0: number };
  paired: {
    diff: number[]; meanDiff: number; medianDiff: number; ci95: [number, number];
    wins: number; losses: number; ties: number; probSuperiority: number;
    pSign: number; pWilcoxon: number; pSignHolm?: number; pWilcoxonHolm?: number;
  };
}

/** Pure analysis over the raw per-seed cells (GA and random cells for every challenge and seed). */
export function analyse(cells: CellResult[], challenges: string[], seeds: number[]): ChallengeStats[] {
  const out: ChallengeStats[] = [];
  for (const challenge of challenges) {
    const gaCells = seeds.map((s) => cells.find((c) => c.challenge === challenge && c.algorithm === 'ga' && c.seed === s));
    const rnCells = seeds.map((s) => cells.find((c) => c.challenge === challenge && c.algorithm === 'random' && c.seed === s));
    if (gaCells.some((c) => !c) || rnCells.some((c) => !c)) continue;
    const g = gaCells as CellResult[], r = rnCells as CellResult[];
    const gf = g.map((c) => c.finalBest), rf = r.map((c) => c.finalBest);
    const diff = gf.map((x, i) => x - rf[i]);
    const wins = diff.filter((d) => d > TIE_EPS).length;
    const losses = diff.filter((d) => d < -TIE_EPS).length;
    const ties = diff.length - wins - losses;
    const side = (cs: CellResult[], f: number[]) => ({
      finalBest: f, mean: mean(f), sd: std(f, true), median: median(f),
      gen0Mean: mean(cs.map((c) => c.gen0Best)),
      improvedOverGen0: cs.filter((c) => c.finalBest > c.gen0Best).length,
    });
    out.push({
      challenge, seeds,
      ga: side(g, gf), random: side(r, rf),
      paired: {
        diff, meanDiff: mean(diff), medianDiff: median(diff), ci95: bootstrapCI(diff),
        wins, losses, ties, probSuperiority: (wins + 0.5 * ties) / diff.length,
        pSign: signTestTwoSided(diff), pWilcoxon: wilcoxonTwoSided(diff),
      },
    });
  }
  if (out.length) {
    const hs = holm(out.map((s) => s.paired.pSign)), hw = holm(out.map((s) => s.paired.pWilcoxon));
    out.forEach((s, i) => { s.paired.pSignHolm = hs[i]; s.paired.pWilcoxonHolm = hw[i]; });
  }
  return out;
}

// ───────────────────────────── driver ─────────────────────────────

const fmt = (x: number, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : 'n/a');

export function markdownTable(stats: ChallengeStats[]): string {
  const rows = stats.map((s) => {
    const p = s.paired;
    return `| ${s.challenge} | ${fmt(s.ga.mean)} ± ${fmt(s.ga.sd)} | ${fmt(s.ga.median)} | ${fmt(s.random.mean)} ± ${fmt(s.random.sd)} | ${fmt(s.random.median)} ` +
      `| ${fmt(p.meanDiff)} [${fmt(p.ci95[0])}, ${fmt(p.ci95[1])}] | ${p.wins}/${p.losses}/${p.ties} | ${fmt(p.pWilcoxon, 4)} | ${fmt(p.pWilcoxonHolm!, 4)} ` +
      `| ${fmt(p.pSign, 4)} | ${fmt(p.pSignHolm!, 4)} | ${fmt(p.probSuperiority, 2)} |`;
  });
  return ['| challenge | GA mean ± sd | GA median | random mean ± sd | random median | mean GA−random [95 % CI] | wins/losses/ties | Wilcoxon p | Wilcoxon p (Holm) | sign p | sign p (Holm) | A12 |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|', ...rows].join('\n');
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  const challenges = (a.get('challenges', DEFAULT_CHALLENGES.join(',')) as string).split(',').filter(Boolean);
  const nSeeds = Number(a.get('seeds', String(DEFAULT_SEEDS)));
  const budget = Number(a.get('budget', String(DEFAULT_BUDGET)));
  const pop = Number(a.get('pop', String(DEFAULT_POP)));
  const outPath = a.get('out', fileURLToPath(new URL('./paired-study.json', import.meta.url))) as string;
  const jsonl = outPath.replace(/\.json$/, '') + '.runs.jsonl';
  const seeds = Array.from({ length: nSeeds }, (_, i) => i + 1);
  const config = { speciation: false };

  if (!a.has('analyze-only')) {
    const done = readCells(jsonl);
    const cells: CellSpec[] = [];
    for (const challenge of challenges) for (const seed of seeds) for (const algorithm of ['ga', 'random'] as const) {
      cells.push({ challenge, algorithm, seed, pop, budget, robust: false, config });
    }
    const pending = cells.filter((c) => !done.has(cellKey(c)));
    console.log(`${cells.length} runs (${pending.length} pending), budget ${budget}, pop ${pop}, seeds 1..${nSeeds} → ${jsonl}`);
    let i = 0;
    for (const c of pending) {
      i++;
      const r = await runCell(c);
      appendCell(jsonl, r);
      console.log(`${i}/${pending.length} ${cellKey(c)}  gen0 ${r.gen0Best.toFixed(4)} → best ${r.finalBest.toFixed(4)}  evals ${r.evaluations}  ${(r.wallMs / 1000).toFixed(1)}s`);
    }
  }

  const all = [...readCells(jsonl).values()];
  const cells = all.filter((c) => challenges.includes(c.challenge) && seeds.includes(c.seed) && c.budget === budget && c.pop === pop);
  const missing = challenges.flatMap((ch) => seeds.flatMap((s) => (['ga', 'random'] as const).map((al) => cellKey({ challenge: ch, algorithm: al, seed: s })))).filter((k) => !cells.some((c) => c.key === k));
  if (missing.length) { console.error(`${missing.length} runs missing, e.g. ${missing[0]}`); process.exit(1); }

  const stats = analyse(cells, challenges, seeds);
  const summary = {
    protocol: {
      challenges, seeds, budget, pop, config,
      ga: 'compareAlgorithms, algorithm ga, populationSize pop, speciation off; scored best-so-far at <= budget',
      random: 'compareAlgorithms, algorithm random, populationSize pop; scored best-so-far at <= budget',
      tests: 'paired by seed; exact two-sided sign test and exact two-sided Wilcoxon signed-rank (midranks); Holm across challenges',
      bootstrap: `seeded (0x${BOOT_SEED.toString(16)}), ${BOOT_RESAMPLES} resamples, percentile 95 % CI of the mean paired difference`,
    },
    command: 'npx tsx tests/experiments/paired-study.ts',
    challenges: stats,
    runs: cells.map((c) => ({
      key: c.key, challenge: c.challenge, algorithm: c.algorithm, seed: c.seed, evalSeed: c.evalSeed,
      finalBest: c.finalBest, gen0Best: c.gen0Best, evaluations: c.evaluations, evalHash: c.evalHash, wallMs: c.wallMs,
    })),
  };
  writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n');
  console.log(markdownTable(stats));
  console.log(`summary → ${outPath}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => { console.error(e); process.exit(1); });
}
