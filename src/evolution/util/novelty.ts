/** Behaviour-space novelty (k-nearest-neighbour sparseness). */

export function euclidean(a: readonly number[], b: readonly number[]): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}

/** Mean distance from `b` to its k nearest neighbours in `others` (0 when `others` is empty). */
export function noveltyScore(b: readonly number[], others: readonly (readonly number[])[], k: number): number {
  if (others.length === 0) return 0;
  const kk = Math.max(1, Math.min(Math.floor(k), others.length));
  // keep the kk smallest distances via insertion into a small sorted buffer
  const best: number[] = [];
  for (const o of others) {
    const d = euclidean(b, o);
    if (best.length < kk) {
      let i = best.length; best.push(d);
      while (i > 0 && best[i - 1] > d) { best[i] = best[i - 1]; i--; }
      best[i] = d;
    } else if (d < best[kk - 1]) {
      let i = kk - 1;
      while (i > 0 && best[i - 1] > d) { best[i] = best[i - 1]; i--; }
      best[i] = d;
    }
  }
  let s = 0;
  for (const d of best) s += d;
  return s / best.length;
}

/** Novelty of each behaviour relative to the rest of the set plus an archive. */
export function noveltyScores(behaviors: readonly (readonly number[])[], archive: readonly (readonly number[])[], k: number): number[] {
  return behaviors.map((b, i) => {
    const others: (readonly number[])[] = [];
    for (let j = 0; j < behaviors.length; j++) if (j !== i) others.push(behaviors[j]);
    for (const a of archive) others.push(a);
    return noveltyScore(b, others, k);
  });
}
