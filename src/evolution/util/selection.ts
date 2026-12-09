import type { Rng } from '../../core';

/**
 * Tournament selection: draws `k` contestants uniformly (with replacement)
 * from `candidates` (default: all indices of `scores`) and returns the index
 * with the highest score. Ties go to the first drawn.
 */
export function tournamentSelect(scores: readonly number[], k: number, rng: Rng, candidates?: readonly number[]): number {
  const pool = candidates ?? null;
  const n = pool ? pool.length : scores.length;
  if (n === 0) throw new Error('tournamentSelect: empty pool');
  const size = Math.max(1, Math.floor(k));
  let best = pool ? pool[rng.int(0, n - 1)] : rng.int(0, n - 1);
  for (let i = 1; i < size; i++) {
    const c = pool ? pool[rng.int(0, n - 1)] : rng.int(0, n - 1);
    if (scores[c] > scores[best]) best = c;
  }
  return best;
}

/** NSGA-II crowded binary tournament: lower rank wins, then larger crowding distance. */
export function crowdedTournament(rank: readonly number[], crowding: readonly number[], rng: Rng): number {
  const n = rank.length;
  if (n === 0) throw new Error('crowdedTournament: empty pool');
  const a = rng.int(0, n - 1);
  const b = rng.int(0, n - 1);
  if (rank[a] !== rank[b]) return rank[a] < rank[b] ? a : b;
  if (crowding[a] !== crowding[b]) return crowding[a] > crowding[b] ? a : b;
  return a;
}

/** Fitness-proportional pick over non-negative weights (uniform when all zero). */
export function rouletteSelect(weights: readonly number[], rng: Rng): number {
  let total = 0;
  for (const w of weights) total += Math.max(0, w);
  if (total <= 0) return rng.int(0, weights.length - 1);
  let r = rng.next() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= Math.max(0, weights[i]);
    if (r < 0) return i;
  }
  return weights.length - 1;
}
