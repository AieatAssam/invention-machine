/** Threshold-clustering speciation with representatives, plus explicit fitness sharing. */

export interface SpeciesRep<G> { id: number; representative: G }

export interface SpeciationResult<G> {
  /** Species id of each item. */
  assignment: number[];
  /** Surviving species (non-empty), in first-seen order, with member indices. */
  species: { id: number; representative: G; members: number[] }[];
  /** Ids of species created in this call. */
  created: number[];
  nextId: number;
}

/**
 * Assign each item to the first existing species whose representative is
 * within `threshold`; otherwise found a new species with the item as its
 * representative. Representatives of surviving species are kept (callers may
 * re-pick them). Species that receive no members disappear.
 */
export function speciate<G>(items: readonly G[], reps: readonly SpeciesRep<G>[], threshold: number, distance: (a: G, b: G) => number, nextId: number): SpeciationResult<G> {
  const pool: { id: number; representative: G; members: number[] }[] = reps.map((r) => ({ id: r.id, representative: r.representative, members: [] }));
  const assignment = new Array<number>(items.length);
  const created: number[] = [];
  let nid = nextId;
  items.forEach((g, i) => {
    for (const s of pool) {
      if (distance(g, s.representative) < threshold) { s.members.push(i); assignment[i] = s.id; return; }
    }
    const s = { id: nid++, representative: g, members: [i] };
    pool.push(s);
    created.push(s.id);
    assignment[i] = s.id;
  });
  return { assignment, species: pool.filter((s) => s.members.length > 0), created, nextId: nid };
}

/**
 * Explicit fitness sharing: shifts fitness to be non-negative (min → 0, max →
 * 1) and divides by the size of the individual's species.
 */
export function fitnessSharing(fitness: readonly number[], speciesOf: readonly number[]): number[] {
  if (fitness.length === 0) return [];
  let lo = Infinity, hi = -Infinity;
  for (const f of fitness) { if (f < lo) lo = f; if (f > hi) hi = f; }
  const span = hi - lo;
  const size = new Map<number, number>();
  for (const s of speciesOf) size.set(s, (size.get(s) ?? 0) + 1);
  return fitness.map((f, i) => (span > 0 ? (f - lo) / span : 1) / (size.get(speciesOf[i]) ?? 1));
}
