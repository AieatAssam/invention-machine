/** MAP-Elites grid archive over two behaviour dimensions (each in [0,1]). */

export function cellIndex(behavior: readonly number[], dims: readonly [number, number], res: number): number {
  const c = (v: number | undefined) => {
    const x = Number.isFinite(v) ? (v as number) : 0;
    return Math.min(res - 1, Math.max(0, Math.floor(x * res)));
  };
  return c(behavior[dims[1]]) * res + c(behavior[dims[0]]);
}

export type InsertOutcome = 'new' | 'improved' | 'rejected';

/**
 * Generic elite grid. Items are stored by cell; `fitnessOf` decides quality.
 * Serialise with `elites()` (sorted by cell) and rebuild with `from()`.
 */
export class MapElitesArchive<T> {
  private cells = new Map<number, T>();
  constructor(
    readonly dims: readonly [number, number],
    readonly resolution: number,
    private readonly behaviorOf: (t: T) => readonly number[],
    private readonly fitnessOf: (t: T) => number,
  ) {}

  static from<T>(items: readonly T[], dims: readonly [number, number], res: number, behaviorOf: (t: T) => readonly number[], fitnessOf: (t: T) => number): MapElitesArchive<T> {
    const a = new MapElitesArchive<T>(dims, res, behaviorOf, fitnessOf);
    for (const it of items) a.insert(it);
    return a;
  }

  cellOf(item: T): number { return cellIndex(this.behaviorOf(item), this.dims, this.resolution); }

  insert(item: T): InsertOutcome {
    const cell = this.cellOf(item);
    const cur = this.cells.get(cell);
    if (cur === undefined) { this.cells.set(cell, item); return 'new'; }
    if (this.fitnessOf(item) > this.fitnessOf(cur)) { this.cells.set(cell, item); return 'improved'; }
    return 'rejected';
  }

  get(cell: number): T | undefined { return this.cells.get(cell); }
  get size(): number { return this.cells.size; }
  get capacity(): number { return this.resolution * this.resolution; }
  coverage(): number { return this.cells.size / this.capacity; }
  /** Σ max(0, fitness − offset). */
  qdScore(offset = 0): number {
    let s = 0;
    for (const t of this.cells.values()) s += Math.max(0, this.fitnessOf(t) - offset);
    return s;
  }
  /** Elites sorted by cell index (deterministic order). */
  elites(): T[] { return [...this.cells.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]); }
}
