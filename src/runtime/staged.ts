/**
 * Staged robust evaluation (2026-12-12, docs/EVOLUTION.md §G).
 *
 * Robust evaluation (`variation: 'all'`) simulates every candidate under all of the challenge's variations
 * (3–6 for every built-in challenge), so it costs that many times a nominal evaluation. Most offspring are
 * nowhere near the top of the population, and their exact robust score does not change what selection does
 * with them. Staging spends the full cost only where it matters:
 *
 *  1. every candidate is simulated in the NOMINAL variation (index 0);
 *  2. a candidate whose nominal run failed is final (the robust result of a failed nominal run IS the nominal
 *     result — `aggregateResults`);
 *  3. a candidate whose nominal fitness reaches `hints.fullEvaluationGate`, or that is among the
 *     `hints.fullEvaluationTopK` best of the batch by nominal fitness, is simulated in the remaining variations
 *     and aggregated exactly as `variation: 'all'` would (bit-identical fitness, objectives and success);
 *  4. every other candidate keeps its nominal result, marked `robust:partial = 1`, with `success = false`
 *     (success needs every variation and was not checked). Its fitness is below the gate, so it can never
 *     displace a fully evaluated elite or become the champion.
 *
 * The gate comes from the engine (the elite cut of its current population), which is part of the engine's
 * checkpointed state, so staged runs stay deterministic and resume bit-exactly.
 */
import type { EvalOptions, EvalResult, EvaluationHints, Genome } from '../core';
import type { ResultListener } from './backend';
import { aggregateResults, variationFailed } from './evaluate';

/** `score.metrics` key marking a robust-mode result that was scored on the nominal variation only. */
export const PARTIAL_METRIC = 'robust:partial';

export type EvaluateWith = (genomes: Genome[], overrides: Partial<EvalOptions>, signal?: AbortSignal, onResult?: ResultListener) => Promise<EvalResult[]>;

/** Whether a staged evaluation would run anything beyond the nominal variation for these hints. */
export function stagingActive(variationCount: number, hints: EvaluationHints | undefined): boolean {
  return variationCount > 1 && !!hints && (Number.isFinite(hints.fullEvaluationGate) || (hints.fullEvaluationTopK ?? -1) >= 0);
}

function partial(r: EvalResult): EvalResult {
  return {
    ...r,
    score: { ...r.score, success: false, metrics: { ...r.score.metrics, [PARTIAL_METRIC]: 1 } },
  };
}

/** Indices of the candidates that get the full evaluation in the first round (gate or top-k by nominal fitness). */
export function selectFull(nominal: EvalResult[], hints: EvaluationHints): Set<number> {
  const gate = Number.isFinite(hints.fullEvaluationGate) ? (hints.fullEvaluationGate as number) : Infinity;
  const ok = nominal.map((r, i) => ({ r, i })).filter(({ r }) => !variationFailed(r));
  const full = new Set<number>();
  for (const { r, i } of ok) if (r.fitness >= gate) full.add(i);
  const k = Math.max(0, Math.floor(hints.fullEvaluationTopK ?? 0));
  if (k > 0) {
    const ranked = [...ok].sort((a, b) => b.r.fitness - a.r.fitness || a.i - b.i);
    for (const { i } of ranked.slice(0, k)) full.add(i);
  }
  return full;
}

/**
 * Evaluate `genomes` staged (see the module comment). `evaluateWith` must be a binding of the robust options
 * (its `variation` is overridden per pass). `onResult` streams each candidate once, when its result is final.
 *
 * Racing rule: after a round of full evaluations the cut is max(gate, the k-th best full result) (k = topK, at
 * least 1); any nominal-only candidate whose nominal fitness reaches the cut is evaluated fully in another round.
 * When it ends, every nominal-only fitness is below the cut, hence below the best fully evaluated candidate and
 * below the gate, so a nominal-only result can never be the batch's best or enter the engine's elite.
 */
export async function evaluateStaged(
  evaluateWith: EvaluateWith, genomes: Genome[], variationCount: number, hints: EvaluationHints,
  signal?: AbortSignal, onResult?: ResultListener,
): Promise<EvalResult[]> {
  const emit = (i: number, r: EvalResult) => { if (onResult) { try { onResult(i, r); } catch { /* listeners never break evaluation */ } } };
  const nominal = await evaluateWith(genomes, { variation: 0 }, signal);
  const out: (EvalResult | null)[] = nominal.map(() => null);
  nominal.forEach((r, i) => { if (variationFailed(r)) { out[i] = r; emit(i, r); } });
  const gate = Number.isFinite(hints.fullEvaluationGate) ? (hints.fullEvaluationGate as number) : -Infinity;
  const k = Math.max(1, Math.floor(hints.fullEvaluationTopK ?? 1));
  const full = new Set<number>();
  let round = [...selectFull(nominal, hints)].sort((a, b) => a - b);
  while (round.length) {
    await fullRound(evaluateWith, genomes, nominal, round, variationCount, signal, (i, r) => { out[i] = r; emit(i, r); });
    for (const i of round) full.add(i);
    const fullFits = [...full].map((i) => (out[i] as EvalResult)).filter((r) => !variationFailed(r)).map((r) => r.fitness).sort((a, b) => b - a);
    const kth = fullFits.length ? fullFits[Math.min(k, fullFits.length) - 1] : -Infinity;
    const cut = Math.max(gate, kth);
    round = nominal.map((r, i) => i).filter((i) => out[i] === null && !full.has(i) && nominal[i].fitness >= cut);
  }
  nominal.forEach((r, i) => { if (out[i] === null) { out[i] = partial(r); emit(i, out[i] as EvalResult); } });
  return out as EvalResult[];
}

/** Simulate the non-nominal variations of the candidates `idx` and aggregate each one as soon as it is complete. */
async function fullRound(
  evaluateWith: EvaluateWith, genomes: Genome[], nominal: EvalResult[], idx: number[], variationCount: number,
  signal: AbortSignal | undefined, done: (i: number, r: EvalResult) => void,
): Promise<void> {
  const sub = idx.map((i) => genomes[i]);
  const parts: EvalResult[][] = idx.map((i) => [nominal[i]]);
  const remaining = idx.map(() => variationCount - 1);
  const finished = idx.map(() => false);
  const finish = (j: number) => { if (!finished[j]) { finished[j] = true; done(idx[j], aggregate(parts[j])); } };
  const passes: Promise<void>[] = [];
  for (let v = 1; v < variationCount; v++) {
    passes.push(evaluateWith(sub, { variation: v, validateNominal: true }, signal, (j, r) => {
      parts[j][v] = r;
      if (--remaining[j] === 0) finish(j);
    }).then((rs) => { rs.forEach((r, j) => { parts[j][v] = r; }); }));
  }
  await Promise.all(passes);
  idx.forEach((_, j) => finish(j));
}

/**
 * Aggregate per-variation results [nominal, v1, …] like the sequential `variation: 'all'` path, which stops after
 * a failed nominal run or a timed-out variation: later variations are dropped from the aggregate.
 */
function aggregate(rs: EvalResult[]): EvalResult {
  let n = rs.length;
  for (let k = 0; k < rs.length; k++) {
    if ((k === 0 && variationFailed(rs[k])) || rs[k].integrity.includes('timeout')) { n = k + 1; break; }
  }
  const used = rs.slice(0, n);
  return aggregateResults(used, used.map((_, i) => i));
}
