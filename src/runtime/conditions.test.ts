import { describe, expect, it } from 'vitest';
import type { EvalResult, ScoreBreakdown, SuccessCondition } from '../core';
import { aggregateResults, emptyPhysical } from './evaluate';

/** A completed variation result with the given success flag and per-condition status. */
function variation(success: boolean, conditions: SuccessCondition[] | undefined, fitness = 0.5): EvalResult {
  const score: ScoreBreakdown = {
    fitness, objectives: { x: fitness }, normalized: { x: fitness }, metrics: {}, penalties: {}, success, disqualified: null,
  };
  if (conditions) score.conditions = conditions;
  return {
    genomeId: 'g', challengeId: 'c', valid: true, integrity: [], score, fitness, fitnessWorst: fitness,
    physical: emptyPhysical(), behavior: [0, 0, 0, 0], simSteps: 10, simTime: 1, wallMs: 1,
  } as unknown as EvalResult;
}

describe('robust aggregation of per-condition status', () => {
  it('carries the worst variation: a failed success test first, then the fewest conditions met', () => {
    const passing = variation(true, [{ met: true, value: 3 }, { met: true, value: 0.2 }]);
    const near = variation(false, [{ met: true, value: 3 }, { met: false, value: 0.9 }]);
    const far = variation(false, [{ met: false, value: 1 }, { met: false, value: 0.9 }], 0.2);
    const out = aggregateResults([passing, near, far]);
    expect(out.score.success).toBe(false);
    expect(out.score.conditions).toEqual(far.score.conditions);
  });

  it('takes the hold of the same worst variation', () => {
    const passing = variation(true, [{ met: true }]);
    passing.score.hold = { seconds: 2, heldFor: 3, met: true };
    const failing = variation(false, [{ met: true }]);
    failing.score.hold = { seconds: 2, heldFor: 0.5, met: false };
    const out = aggregateResults([passing, failing]);
    expect(out.score.hold).toEqual({ seconds: 2, heldFor: 0.5, met: false });
  });

  it('uses the earliest variation on a tie', () => {
    const a = variation(false, [{ met: false, value: 1 }]);
    const b = variation(false, [{ met: false, value: 2 }]);
    expect(aggregateResults([a, b]).score.conditions).toEqual(a.score.conditions);
  });

  it('keeps the conditions of a fully passing robust result', () => {
    const a = variation(true, [{ met: true, value: 3, heldFor: 1.5 }]);
    const b = variation(true, [{ met: true, value: 4, heldFor: 2 }]);
    const out = aggregateResults([a, b]);
    expect(out.score.success).toBe(true);
    expect(out.score.conditions).toEqual([{ met: true, value: 3, heldFor: 1.5 }]);
  });

  it('leaves the result without conditions when no variation reports them, and never touches a single result', () => {
    const a = variation(true, undefined);
    expect(aggregateResults([a, variation(true, undefined)]).score.conditions).toBeUndefined();
    const solo = variation(false, [{ met: false }]);
    expect(aggregateResults([solo])).toBe(solo);
  });

  it('does not change the aggregate fitness or success', () => {
    const withC = [variation(true, [{ met: true }], 0.4), variation(false, [{ met: false }], 0.6)];
    const without = [variation(true, undefined, 0.4), variation(false, undefined, 0.6)];
    const a = aggregateResults(withC);
    const b = aggregateResults(without);
    expect(Object.is(a.fitness, b.fitness)).toBe(true);
    expect(Object.is(a.fitnessWorst, b.fitnessWorst)).toBe(true);
    expect(a.score.success).toBe(b.score.success);
    expect(JSON.stringify(a.score.objectives)).toBe(JSON.stringify(b.score.objectives));
  });
});
