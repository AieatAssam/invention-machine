/**
 * Paired GA-vs-random-search study on the REAL physics stack (docs/EVOLUTION.md §F, criterion 5).
 *
 *   npx tsx tests/experiments/paired-study.ts --challenges crate-lift,handling-stack   # one shard (resumable)
 *   npx tsx tests/experiments/paired-study.ts --analyze-only                          # tables and JSON from the raw runs
 *
 * Full study: three shards in parallel (they append to one JSONL, one write per line), then --analyze-only:
 *   npx tsx tests/experiments/paired-study.ts --challenges crate-lift,loco-rough
 *   npx tsx tests/experiments/paired-study.ts --challenges handling-stack,energy-regenerative
 *   npx tsx tests/experiments/paired-study.ts --challenges handling-retrieve-alcove
 *   npx tsx tests/experiments/paired-study.ts --analyze-only
 *
 * Product equivalence (checked against scripts/challenge-lab.ts, which calls runHeadless): each run builds the
 * same evaluator (MainThreadBackend.bind with seed = defaultEvalSeed({seed}), variation 0), the same nominal
 * GenomeContext (genomeContextFor(resolveChallenge(...)), including keep-out boxes and object poses), the same
 * engine defaults (normalizeConfig, i.e. DEFAULT_EVOLUTION_CONFIG with populationSize 32, speciation false).
 * Sanity check: handling-stack, GA, seed 1 must reproduce the lab's gen-0 best 0.1741 and its curve.
 * A previous version of this runner used a GenomeContext without keepOut and objectPoses; its results are kept as
 * tests/experiments/paired-study.legacy-context.{json,runs.jsonl} and are NOT used for any claim.
 *
 * Design (fixed before results of this version):
 *   - challenges: crate-lift (seed, handling), handling-stack, handling-retrieve-alcove (handling),
 *     loco-rough (locomotion), energy-regenerative (energy).
 *   - seeds 1..10, all kept; GA and random search share the evaluation seed of each seed number.
 *   - equal budget 640 evaluations, scored by best-so-far at <= 640 (bestAt on the run's curve).
 *
 * Per challenge: paired wins/losses/ties, exact two-sided sign test, exact two-sided Wilcoxon signed-rank
 * (midranks for ties), seeded bootstrap 95 % CI of the mean paired difference, Holm across the challenges.
 * Pooled over all pairs: wins/losses/ties and an exact sign test, labelled as pooled (pairs of different
 * challenges are not independent, so it is descriptive).
 *
 * Output: tests/experiments/paired-study.json (summary, per-challenge stats, every per-seed number) and the
 * append-only raw log tests/experiments/paired-study.runs.jsonl (one line per run, including the curve).
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AlgorithmId, ChallengeSpec, GenomeContext } from '../../src/core';
import { Rng } from '../../src/core';
import { compareAlgorithms, mean, median, std, type CurvePoint } from '../../src/evolution';
import { genomeOps } from '../../src/genome';
import { MainThreadBackend, defaultEvalSeed, genomeContextFor } from '../../src/runtime';
import { realRuntimeDeps } from '../../src/runtime/deps.real';
import { bestAt, loadChallenge, parseArgs } from '../../scripts/experiments/lib';

export const DEFAULT_CHALLENGES = ['crate-lift', 'handling-stack', 'handling-retrieve-alcove', 'loco-rough', 'energy-regenerative'];
export const DEFAULT_SEEDS = 10;
export const DEFAULT_BUDGET = 640;
export const DEFAULT_POP = 32;
const TIE_EPS = 1e-9;
const BOOT_RESAMPLES = 10_000;
const BOOT_SEED = 0x5eed;
const OUT_DEFAULT = fileURLToPath(new URL('./paired-study.json', import.meta.url));

// ───────────────────────────── one product-equivalent run ─────────────────────────────

export interface PairedRun {
  key: string; challenge: string; algorithm: AlgorithmId; seed: number; evalSeed: number; pop: number; budget: number;
  finalBest: number; gen0Best: number; evaluations: number; curve: CurvePoint[]; wallMs: number;
}

export const runKey = (c: { challenge: string; algorithm: string; seed: number; pop: number; budget: number }) =>
  `${c.challenge}|${c.algorithm}|${c.seed}|pop${c.pop}|b${c.budget}`;

/** Same evaluator, context and engine configuration as runHeadless (src/runtime/headless.ts). */
export async function runPairedCell(challenge: string, algorithm: AlgorithmId, seed: number, pop: number, budget: number): Promise<PairedRun> {
  const t0 = Date.now();
  const spec: ChallengeSpec = await loadChallenge(challenge);
  const evalSeed = defaultEvalSeed({ seed } as never);
  const nominal = realRuntimeDeps.resolveChallenge(spec, { seed: evalSeed, variationIndex: 0 });
  const ctx: GenomeContext = genomeContextFor(nominal);
  const backend = new MainThreadBackend(realRuntimeDeps, { perfMode: 'max', sliceMs: Infinity });
  // GA breeds (pop − elites) per generation; enough generations to reach the budget (as in scripts/experiments/lib.ts).
  const generations = Math.ceil((3 * Math.max(0, budget - pop)) / (2 * pop)) + 4;
  let run;
  try {
    const evaluator = backend.bind(spec, { seed: evalSeed, variation: 0 });
    const res = await compareAlgorithms({
      algorithms: [algorithm], seeds: [seed], generations, evaluationBudget: budget,
      config: { populationSize: pop, speciation: false },
      ops: genomeOps, ctx, makeEvaluator: () => evaluator,
    });
    run = res.summaries[0].runs[0];
  } finally { backend.dispose(); }
  return {
    key: runKey({ challenge, algorithm, seed, pop, budget }), challenge, algorithm, seed, evalSeed, pop, budget,
    finalBest: bestAt(run.curve, budget), gen0Best: run.curve[0]?.best ?? Number.NaN,
    evaluations: run.evaluations, curve: run.curve, wallMs: Date.now() - t0,
  };
}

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

/** Two-sided Wilcoxon signed-rank test by enumeration of all 2^n sign patterns (midranks for tied |d|). */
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

/** Holm step-down adjusted p-values, in input order. */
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

/** Seeded percentile bootstrap 95 % CI of the mean paired difference. */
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

// ───────────────────────────── statistics ─────────────────────────────

export interface ArmStats { finalBest: number[]; mean: number; sd: number; median: number; gen0Mean: number; improvedOverGen0: number }
export interface ChallengeStats {
  challenge: string; seeds: number[];
  ga: ArmStats; random: ArmStats;
  paired: {
    diff: number[]; meanDiff: number; medianDiff: number; ci95: [number, number];
    wins: number; losses: number; ties: number; probSuperiority: number;
    pSign: number; pWilcoxon: number; pSignHolm?: number; pWilcoxonHolm?: number;
  };
}

/** Pure analysis over the raw runs (both arms for every challenge and seed). */
export function analyse(runs: PairedRun[], challenges: string[], seeds: number[], pop: number, budget: number): ChallengeStats[] {
  const pick = (ch: string, al: AlgorithmId, s: number) => runs.find((r) => r.challenge === ch && r.algorithm === al && r.seed === s && r.pop === pop && r.budget === budget);
  const out: ChallengeStats[] = [];
  for (const challenge of challenges) {
    const g = seeds.map((s) => pick(challenge, 'ga', s)), r = seeds.map((s) => pick(challenge, 'random', s));
    if (g.some((x) => !x) || r.some((x) => !x)) continue;
    const gr = g as PairedRun[], rr = r as PairedRun[];
    const gf = gr.map((x) => x.finalBest), rf = rr.map((x) => x.finalBest);
    const diff = gf.map((x, i) => x - rf[i]);
    const wins = diff.filter((d) => d > TIE_EPS).length;
    const losses = diff.filter((d) => d < -TIE_EPS).length;
    const ties = diff.length - wins - losses;
    const arm = (rs: PairedRun[], f: number[]): ArmStats => ({
      finalBest: f, mean: mean(f), sd: std(f, true), median: median(f),
      gen0Mean: mean(rs.map((x) => x.gen0Best)), improvedOverGen0: rs.filter((x) => x.finalBest > x.gen0Best + TIE_EPS).length,
    });
    out.push({
      challenge, seeds, ga: arm(gr, gf), random: arm(rr, rf),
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

/** Pooled descriptive result over all pairs (challenge × seed); pairs of different challenges are not independent. */
export function pooled(stats: ChallengeStats[]): { pairs: number; wins: number; losses: number; ties: number; pSign: number; meanDiff: number } {
  const diffs = stats.flatMap((s) => s.paired.diff);
  return {
    pairs: diffs.length,
    wins: diffs.filter((d) => d > TIE_EPS).length,
    losses: diffs.filter((d) => d < -TIE_EPS).length,
    ties: diffs.filter((d) => Math.abs(d) <= TIE_EPS).length,
    pSign: signTestTwoSided(diffs),
    meanDiff: mean(diffs),
  };
}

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

// ───────────────────────────── driver ─────────────────────────────

function readRuns(path: string): PairedRun[] {
  if (!existsSync(path)) return [];
  const out: PairedRun[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line) as PairedRun); } catch { /* torn line from a killed shard: ignore */ }
  }
  return out;
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  const challenges = (a.get('challenges', DEFAULT_CHALLENGES.join(',')) as string).split(',').filter(Boolean);
  const nSeeds = Number(a.get('seeds', String(DEFAULT_SEEDS)));
  const budget = Number(a.get('budget', String(DEFAULT_BUDGET)));
  const pop = Number(a.get('pop', String(DEFAULT_POP)));
  const outPath = a.get('out', OUT_DEFAULT) as string;
  const jsonl = outPath.replace(/\.json$/, '') + '.runs.jsonl';
  const seeds = Array.from({ length: nSeeds }, (_, i) => i + 1);

  if (!a.has('analyze-only')) {
    const done = new Set(readRuns(jsonl).map((r) => r.key));
    const pending: { challenge: string; algorithm: AlgorithmId; seed: number }[] = [];
    const shard = a.get('shard', '0/1') as string; // k/n: run every n-th pending cell (parallel processes append to one JSONL)
    const [sk, sn] = shard.split('/').map(Number);
    let idx = 0;
    for (const challenge of challenges) for (const seed of seeds) for (const algorithm of ['ga', 'random'] as const) {
      const mine = idx++ % sn === sk;
      if (mine && !done.has(runKey({ challenge, algorithm, seed, pop, budget }))) pending.push({ challenge, algorithm, seed });
    }
    console.log(`${pending.length} runs pending for ${challenges.join(',')} (budget ${budget}, pop ${pop}) → ${jsonl}`);
    let i = 0;
    for (const p of pending) {
      i++;
      const r = await runPairedCell(p.challenge, p.algorithm, p.seed, pop, budget);
      appendFileSync(jsonl, JSON.stringify(r) + '\n');
      console.log(`${i}/${pending.length} ${r.key}  gen0 ${r.gen0Best.toFixed(4)} → best ${r.finalBest.toFixed(4)}  evals ${r.evaluations}  ${(r.wallMs / 1000).toFixed(1)}s`);
    }
    return;
  }

  const runs = readRuns(jsonl);
  const missing = challenges.flatMap((ch) => seeds.flatMap((s) => (['ga', 'random'] as const).map((al) => runKey({ challenge: ch, algorithm: al, seed: s, pop, budget }))))
    .filter((k) => !runs.some((r) => r.key === k));
  if (missing.length) { console.error(`${missing.length} runs missing, e.g. ${missing[0]}`); process.exit(1); }
  const stats = analyse(runs, challenges, seeds, pop, budget);
  const pool = pooled(stats);
  const holmFamily = stats.map((s) => s.challenge);
  const summary = {
    protocol: {
      challenges, seeds, budget, pop, config: { populationSize: pop, speciation: false },
      runner: 'runPairedCell: MainThreadBackend.bind(spec,{seed: defaultEvalSeed, variation 0}), genomeContextFor(nominal), compareAlgorithms (normalizeConfig defaults)',
      ga: 'algorithm ga; scored best-so-far at <= budget',
      random: 'algorithm random; same population size; scored best-so-far at <= budget',
      tests: 'paired by seed; exact two-sided sign test and exact two-sided Wilcoxon signed-rank (midranks); Holm across challenges',
      pooled: 'all challenge × seed pairs, exact sign test; descriptive only (pairs of different challenges are not independent)',
      bootstrap: `seeded (0x${BOOT_SEED.toString(16)}), ${BOOT_RESAMPLES} resamples, percentile 95 % CI of the mean paired difference`,
      holmFamily,
    },
    command: 'npx tsx tests/experiments/paired-study.ts --analyze-only (after the shard runs listed in the file header)',
    challenges: stats,
    pooled: pool,
    runs: runs.map((r) => ({
      key: r.key, challenge: r.challenge, algorithm: r.algorithm, seed: r.seed, evalSeed: r.evalSeed,
      finalBest: r.finalBest, gen0Best: r.gen0Best, evaluations: r.evaluations, wallMs: r.wallMs,
    })),
  };
  writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n');
  console.log(markdownTable(stats));
  console.log(`pooled: ${pool.pairs} pairs, GA wins/losses/ties ${pool.wins}/${pool.losses}/${pool.ties}, sign p ${fmt(pool.pSign, 4)}, mean diff ${fmt(pool.meanDiff, 4)}`);
  console.log(`summary → ${outPath}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => { console.error(e); process.exit(1); });
}
