/** Pareto utilities. All objectives are MAXIMISED. */

/** a dominates b: a ≥ b in every objective and > in at least one. */
export function dominates(a: readonly number[], b: readonly number[]): boolean {
  let better = false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return false;
    if (a[i] > b[i]) better = true;
  }
  return better;
}

/** Deb's fast non-dominated sort. Returns fronts as arrays of indices (front 0 = non-dominated). */
export function nonDominatedSort(objs: readonly (readonly number[])[]): number[][] {
  const n = objs.length;
  const dominatedBy: number[][] = Array.from({ length: n }, () => []);
  const count = new Array<number>(n).fill(0);
  const fronts: number[][] = [[]];
  for (let p = 0; p < n; p++) {
    for (let q = p + 1; q < n; q++) {
      if (dominates(objs[p], objs[q])) { dominatedBy[p].push(q); count[q]++; }
      else if (dominates(objs[q], objs[p])) { dominatedBy[q].push(p); count[p]++; }
    }
  }
  for (let p = 0; p < n; p++) if (count[p] === 0) fronts[0].push(p);
  let i = 0;
  while (fronts[i].length > 0) {
    const next: number[] = [];
    for (const p of fronts[i]) {
      for (const q of dominatedBy[p]) {
        count[q]--;
        if (count[q] === 0) next.push(q);
      }
    }
    next.sort((a, b) => a - b);
    i++;
    fronts.push(next);
  }
  fronts.pop();
  return fronts;
}

/** Pareto rank per index (0 = first front). */
export function paretoRanks(objs: readonly (readonly number[])[]): number[] {
  const r = new Array<number>(objs.length).fill(0);
  nonDominatedSort(objs).forEach((f, k) => { for (const i of f) r[i] = k; });
  return r;
}

/**
 * Crowding distance of each member of `front` (aligned with `front`).
 * Boundary solutions of every objective get +Infinity.
 */
export function crowdingDistance(objs: readonly (readonly number[])[], front: readonly number[]): number[] {
  const n = front.length;
  const d = new Array<number>(n).fill(0);
  if (n === 0) return d;
  if (n <= 2) return d.fill(Infinity);
  const m = objs[front[0]].length;
  for (let k = 0; k < m; k++) {
    const order = front.map((_, i) => i).sort((a, b) => objs[front[a]][k] - objs[front[b]][k] || a - b);
    const lo = objs[front[order[0]]][k];
    const hi = objs[front[order[n - 1]]][k];
    d[order[0]] = Infinity;
    d[order[n - 1]] = Infinity;
    const range = hi - lo;
    if (range <= 0) continue;
    for (let i = 1; i < n - 1; i++) {
      if (d[order[i]] === Infinity) continue;
      d[order[i]] += (objs[front[order[i + 1]]][k] - objs[front[order[i - 1]]][k]) / range;
    }
  }
  return d;
}

/** Exact 2-D hypervolume (maximisation) dominated by `points` and bounded below by `ref`. */
export function hypervolume2D(points: readonly (readonly number[])[], ref: readonly [number, number] = [0, 0]): number {
  const pts = points.filter((p) => p[0] > ref[0] && p[1] > ref[1]).map((p) => [p[0], p[1]] as [number, number]);
  pts.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  let hv = 0;
  let yMax = ref[1];
  for (const [x, y] of pts) {
    if (y > yMax) { hv += (x - ref[0]) * (y - yMax); yMax = y; }
  }
  return hv;
}
