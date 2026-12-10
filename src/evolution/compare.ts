/**
 * Algorithm comparison harness: runs each algorithm over several seeds with
 * the same budget and reports best-so-far curves, final statistics and
 * pairwise Mann–Whitney U tests (Holm-corrected).
 */
import type { AlgorithmId, Evaluator, EvolutionConfig, Genome, GenomeContext, GenomeOps } from '../core';
import { normalizeConfig } from './config';
import { createEngine } from './engine';
import { mannWhitneyU, mean, median, std } from './util/stats';

export interface CompareProgress {
  algorithm: AlgorithmId;
  seed: number;
  generation: number;
  evaluations: number;
  bestEver: number;
  /** Completed runs / total runs. */
  runsDone: number;
  runsTotal: number;
}

export interface CompareOptions {
  algorithms: AlgorithmId[];
  seeds: number[];
  /** Generations per run (after init). */
  generations: number;
  /** Optional equal evaluation budget: a run also stops once it has used this many evaluations. */
  evaluationBudget?: number;
  /** Shared configuration (algorithm & seed are overridden per run). */
  config?: Partial<EvolutionConfig>;
  /** Per-algorithm overrides on top of `config`. */
  configOverrides?: Partial<Record<AlgorithmId, Partial<EvolutionConfig>>>;
  ops: GenomeOps;
  ctx: GenomeContext;
  makeEvaluator: (algorithm: AlgorithmId, seed: number) => Evaluator;
  /** A run succeeds when its best-ever fitness ≥ this; otherwise when the best-ever result reports `success`. */
  successThreshold?: number;
  /** Significance level for `significant` flags (default 0.05, after Holm correction). */
  alpha?: number;
  /** Number of points on the common evaluation grid of `meanCurve` (default 25). */
  curvePoints?: number;
  initialGenomes?: Genome[];
  onProgress?: (p: CompareProgress) => void;
  signal?: AbortSignal;
}

export interface CurvePoint { generation: number; evaluations: number; best: number }

export interface RunRecord {
  algorithm: AlgorithmId;
  seed: number;
  curve: CurvePoint[];
  /** Best-ever fitness at the end of the run, or after ≤ evaluationBudget evaluations when a budget is set. */
  finalBest: number;
  evaluations: number;
  success: boolean;
  /** Evaluations used when success was first reached (null if never). */
  evaluationsToSuccess: number | null;
}

export interface AlgorithmSummary {
  algorithm: AlgorithmId;
  runs: RunRecord[];
  finals: number[];
  mean: number; std: number; median: number; min: number; max: number;
  successRate: number;
  /** Mean ± std of best-so-far on the common evaluation grid. */
  meanCurve: { evaluations: number; mean: number; std: number }[];
}

export interface PairwiseTest {
  a: AlgorithmId;
  b: AlgorithmId;
  u: number;
  p: number;
  /** Holm–Bonferroni adjusted p over all pairs. */
  pAdjusted: number;
  /** Vargha–Delaney A12: probability that a run of `a` ends better than one of `b`. */
  a12: number;
  significant: boolean;
  /** The significantly better algorithm, if any. */
  better: AlgorithmId | null;
}

export interface ComparisonResult {
  algorithms: AlgorithmId[];
  seeds: number[];
  grid: number[];
  summaries: AlgorithmSummary[];
  pairwise: PairwiseTest[];
}

function bestAt(curve: CurvePoint[], evals: number): number {
  let v = curve[0]?.best ?? 0;
  for (const p of curve) { if (p.evaluations <= evals) v = p.best; else break; }
  return v;
}

export async function compareAlgorithms(opts: CompareOptions): Promise<ComparisonResult> {
  const { algorithms, seeds, generations, ops, ctx, makeEvaluator, onProgress, signal } = opts;
  const alpha = opts.alpha ?? 0.05;
  const runsTotal = algorithms.length * seeds.length;
  let runsDone = 0;
  const runs = new Map<AlgorithmId, RunRecord[]>();
  for (const algorithm of algorithms) {
    const list: RunRecord[] = [];
    for (const seed of seeds) {
      if (signal?.aborted) { const e = new Error('Comparison aborted'); e.name = 'AbortError'; throw e; }
      const config = normalizeConfig({ ...(opts.config ?? {}), ...(opts.configOverrides?.[algorithm] ?? {}), algorithm, seed });
      const engine = createEngine(config, ops, ctx, makeEvaluator(algorithm, seed));
      const curve: CurvePoint[] = [];
      let evaluationsToSuccess: number | null = null;
      const record = (r: Awaited<ReturnType<typeof engine.step>>) => {
        curve.push({ generation: r.stats.generation, evaluations: r.stats.evaluations, best: r.stats.bestEver });
        const hit = opts.successThreshold !== undefined ? r.stats.bestEver >= opts.successThreshold : r.population.some((p) => p.result.valid && p.result.score.success);
        if (hit && evaluationsToSuccess === null) evaluationsToSuccess = r.stats.evaluations;
        onProgress?.({ algorithm, seed, generation: r.stats.generation, evaluations: r.stats.evaluations, bestEver: r.stats.bestEver, runsDone, runsTotal });
      };
      record(await engine.init(opts.initialGenomes ? [...opts.initialGenomes] : undefined, signal));
      for (let g = 0; g < generations; g++) {
        if (opts.evaluationBudget !== undefined && curve[curve.length - 1].evaluations >= opts.evaluationBudget) break;
        record(await engine.step(signal));
      }
      const last = curve[curve.length - 1];
      const state = engine.getState();
      // With an evaluation budget, score best-so-far after ≤ budget evaluations: the last
      // generation may overshoot the budget by up to one batch, which would favour
      // algorithms with large batches.
      const budget = opts.evaluationBudget;
      const finalBest = budget !== undefined ? bestAt(curve, budget) : last.best;
      const success = opts.successThreshold !== undefined
        ? finalBest >= opts.successThreshold
        : budget !== undefined
          ? evaluationsToSuccess !== null && evaluationsToSuccess <= budget
          : evaluationsToSuccess !== null || !!state.bestEver?.result.score.success;
      list.push({ algorithm, seed, curve, finalBest, evaluations: last.evaluations, success, evaluationsToSuccess });
      runsDone++;
    }
    runs.set(algorithm, list);
  }

  const maxEval = Math.max(1, ...[...runs.values()].flat().map((r) => r.evaluations));
  const nPts = Math.max(2, opts.curvePoints ?? 25);
  const grid = Array.from({ length: nPts }, (_, i) => Math.round((maxEval * (i + 1)) / nPts));

  const summaries: AlgorithmSummary[] = algorithms.map((algorithm) => {
    const rs = runs.get(algorithm) ?? [];
    const finals = rs.map((r) => r.finalBest);
    return {
      algorithm, runs: rs, finals,
      mean: mean(finals), std: std(finals, true), median: median(finals),
      min: finals.length ? Math.min(...finals) : 0, max: finals.length ? Math.max(...finals) : 0,
      successRate: rs.length ? rs.filter((r) => r.success).length / rs.length : 0,
      meanCurve: grid.map((e) => { const v = rs.map((r) => bestAt(r.curve, e)); return { evaluations: e, mean: mean(v), std: std(v, true) }; }),
    };
  });

  const pairs: Omit<PairwiseTest, 'pAdjusted' | 'significant' | 'better'>[] = [];
  for (let i = 0; i < summaries.length; i++) {
    for (let j = i + 1; j < summaries.length; j++) {
      const t = mannWhitneyU(summaries[i].finals, summaries[j].finals);
      pairs.push({ a: summaries[i].algorithm, b: summaries[j].algorithm, u: t.u, p: t.p, a12: t.a12 });
    }
  }
  // Holm–Bonferroni
  const order = pairs.map((_, i) => i).sort((x, y) => pairs[x].p - pairs[y].p);
  const adj = new Array<number>(pairs.length).fill(1);
  let running = 0;
  order.forEach((idx, k) => { running = Math.max(running, Math.min(1, pairs[idx].p * (pairs.length - k))); adj[idx] = running; });
  const pairwise: PairwiseTest[] = pairs.map((p, i) => {
    const significant = adj[i] < alpha;
    return { ...p, pAdjusted: adj[i], significant, better: significant ? (p.a12 > 0.5 ? p.a : p.b) : null };
  });
  return { algorithms: [...algorithms], seeds: [...seeds], grid, summaries, pairwise };
}
