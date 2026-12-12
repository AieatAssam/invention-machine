/**
 * How a candidate that was checked on the standard world only (staged robust evaluation) is described. Such a
 * result has success = false and is never shown as solved; it is shown as "checked on the standard world only".
 */
import type { EvalResult } from '@/core';

/** Metric key set by the runtime on a partial result (runtime PARTIAL_METRIC; the runtime test pins the two together). */
export const PARTIAL_KEY = 'robust:partial';

/** What a partial candidate is called in the UI: never "Not solved", never "Solved". */
export const PARTIAL_LABEL = 'Checked on the standard world only';

export function isPartial(r: Pick<EvalResult, 'score'> | null | undefined): boolean {
  return r?.score?.metrics?.[PARTIAL_KEY] === 1;
}
