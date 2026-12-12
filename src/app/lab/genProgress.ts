/**
 * Within-generation progress that stays honest while staged robust evaluation submits extra work mid-generation:
 * the submitted total can grow, so the counts are kept monotone within a generation (done never passes total,
 * neither ever decreases), the fraction is done / total (never above 1), and the display notes when more work was
 * queued after the generation began.
 */
export interface GenSample { index: number; done: number; total: number }

export interface StableProgress extends GenSample {
  /** The total seen when this generation was first sampled. */
  base: number;
  /** done / total, within [0, 1]. */
  fraction: number;
  /** More evaluations were queued after the generation began (staged re-tests). */
  grew: boolean;
}

const whole = (v: number): number => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

export function stableProgress(prev: StableProgress | null, g: GenSample): StableProgress {
  const sameGen = prev !== null && prev.index === g.index;
  const total = Math.max(sameGen ? prev.total : 0, whole(g.total));
  const done = Math.min(total, Math.max(sameGen ? prev.done : 0, whole(g.done)));
  const base = sameGen ? prev.base : total;
  return {
    index: g.index,
    done,
    total,
    base,
    fraction: total > 0 ? Math.min(1, Math.max(0, done / total)) : 0,
    grew: sameGen ? prev.grew || total > base : false,
  };
}
