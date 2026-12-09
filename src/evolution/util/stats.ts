/** Descriptive statistics and non-parametric significance tests (pure). */

export function mean(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

/** Population standard deviation (n denominator) when `sample` is false, else n−1. */
export function std(xs: readonly number[], sample = false): number {
  const n = xs.length;
  if (n < 2) return 0;
  const m = mean(xs);
  let s = 0;
  for (const x of xs) s += (x - m) * (x - m);
  return Math.sqrt(s / (sample ? n - 1 : n));
}

export function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const a = [...xs].sort((p, q) => p - q);
  const h = a.length >> 1;
  return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
}

export function quantile(xs: readonly number[], q: number): number {
  if (xs.length === 0) return 0;
  const a = [...xs].sort((p, r) => p - r);
  const pos = Math.min(1, Math.max(0, q)) * (a.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 erf, |error| < 1.5e-7). */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** Average ranks (1-based) with ties sharing the mean rank. */
export function ranks(xs: readonly number[]): number[] {
  const idx = xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b]);
  const r = new Array<number>(xs.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && xs[idx[j + 1]] === xs[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k]] = avg;
    i = j + 1;
  }
  return r;
}

export interface MannWhitneyResult {
  /** U statistic of sample a (number of (a,b) pairs with a > b, ties counting ½). */
  u: number;
  /** Two-sided p-value. */
  p: number;
  /** Normal-approximation z (0 when the exact distribution was used). */
  z: number;
  /** Vargha–Delaney A12 = P(a > b) + ½P(a = b): 0.5 = no effect, >0.5 = a tends to be larger. */
  a12: number;
  method: 'exact' | 'normal';
}

/** Exact null distribution of U for sizes m, n (no ties): counts[u]. */
function exactUCounts(m: number, n: number): number[] {
  // f[i][j] = distribution for sizes (i, j); f(i,j,u) = f(i-1,j,u-j) + f(i,j-1,u)
  let prev: number[][] = [];
  for (let i = 0; i <= m; i++) {
    const row: number[][] = [];
    for (let j = 0; j <= n; j++) {
      const size = i * j + 1;
      const d = new Array<number>(size).fill(0);
      if (i === 0 || j === 0) d[0] = 1;
      else {
        const a = prev[j];      // (i-1, j)
        const b = row[j - 1];   // (i, j-1)
        for (let u = 0; u < size; u++) {
          d[u] = (u - j >= 0 && u - j < a.length ? a[u - j] : 0) + (u < b.length ? b[u] : 0);
        }
      }
      row.push(d);
    }
    prev = row;
  }
  return prev[n];
}

/**
 * Two-sided Mann–Whitney U test. Exact p for small tie-free samples
 * (n1+n2 ≤ 40), otherwise the normal approximation with tie and continuity
 * corrections.
 */
export function mannWhitneyU(a: readonly number[], b: readonly number[]): MannWhitneyResult {
  const n1 = a.length;
  const n2 = b.length;
  if (n1 === 0 || n2 === 0) return { u: 0, p: 1, z: 0, a12: 0.5, method: 'normal' };
  const all = [...a, ...b];
  const r = ranks(all);
  let r1 = 0;
  for (let i = 0; i < n1; i++) r1 += r[i];
  const u = r1 - (n1 * (n1 + 1)) / 2;
  const a12 = u / (n1 * n2);
  const n = n1 + n2;
  // tie term
  const counts = new Map<number, number>();
  for (const x of all) counts.set(x, (counts.get(x) ?? 0) + 1);
  let tieSum = 0;
  for (const t of counts.values()) tieSum += t * t * t - t;
  if (tieSum === 0 && n <= 40) {
    const dist = exactUCounts(n1, n2);
    let total = 0;
    for (const c of dist) total += c;
    const uMin = Math.min(u, n1 * n2 - u);
    let tail = 0;
    for (let k = 0; k <= Math.floor(uMin + 1e-9); k++) tail += dist[k];
    return { u, p: Math.min(1, (2 * tail) / total), z: 0, a12, method: 'exact' };
  }
  const mu = (n1 * n2) / 2;
  const sigma = Math.sqrt(((n1 * n2) / 12) * ((n + 1) - tieSum / (n * (n - 1))));
  if (sigma === 0) return { u, p: 1, z: 0, a12, method: 'normal' };
  const diff = u - mu;
  const z = (Math.sign(diff) * Math.max(0, Math.abs(diff) - 0.5)) / sigma;
  const p = Math.min(1, 2 * (1 - normalCdf(Math.abs(z))));
  return { u, p, z, a12, method: 'normal' };
}
