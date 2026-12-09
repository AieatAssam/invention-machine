import { euclidean } from './novelty';

/**
 * Mean pairwise distance over (a deterministic, evenly spaced sample of at
 * most `maxItems` of) `items`. No randomness, so it never perturbs RNG streams.
 */
export function meanPairwiseDistance<T>(items: readonly T[], dist: (a: T, b: T) => number, maxItems = 24): number {
  const n = items.length;
  if (n < 2) return 0;
  const m = Math.min(n, Math.max(2, maxItems));
  const sample: T[] = [];
  for (let i = 0; i < m; i++) sample.push(items[Math.floor((i * n) / m)]);
  let s = 0;
  let c = 0;
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      const d = dist(sample[i], sample[j]);
      if (Number.isFinite(d)) { s += d; c++; }
    }
  }
  return c ? s / c : 0;
}

export function behavioralDiversity(behaviors: readonly (readonly number[])[], maxItems = 24): number {
  return meanPairwiseDistance(behaviors, euclidean, maxItems);
}

export function genotypicDiversity<G>(genomes: readonly G[], distance: (a: G, b: G) => number, maxItems = 24): number {
  return meanPairwiseDistance(genomes, distance, maxItems);
}

/** Shannon entropy (nats) of a categorical assignment, e.g. species ids or grid cells. */
export function assignmentEntropy(labels: readonly (number | string)[]): number {
  if (labels.length === 0) return 0;
  const counts = new Map<number | string, number>();
  for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  let h = 0;
  for (const c of counts.values()) { const p = c / labels.length; h -= p * Math.log(p); }
  return h;
}

/** Fraction of `res × res` grid cells touched by 2-D points in [0,1]². */
export function gridCoverage(points: readonly (readonly number[])[], dims: readonly [number, number], res: number): number {
  const cells = new Set<number>();
  for (const p of points) {
    const x = Math.min(res - 1, Math.max(0, Math.floor((p[dims[0]] ?? 0) * res)));
    const y = Math.min(res - 1, Math.max(0, Math.floor((p[dims[1]] ?? 0) * res)));
    cells.add(y * res + x);
  }
  return cells.size / (res * res);
}
