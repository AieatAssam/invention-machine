import { describe, expect, it } from 'vitest';
import { PARTIAL_METRIC } from '@/runtime';
import { isPartial, PARTIAL_KEY, PARTIAL_LABEL } from './candidateStatus';
import { stableProgress, type StableProgress } from './genProgress';

describe('stableProgress', () => {
  it('counts up within a generation and never passes 100%', () => {
    let p = stableProgress(null, { index: 2, done: 0, total: 100 });
    for (const done of [10, 60, 100]) p = stableProgress(p, { index: 2, done, total: 100 });
    expect(p).toMatchObject({ done: 100, total: 100, fraction: 1, grew: false });
    // a late sample that claims more done than submitted is clamped
    expect(stableProgress(p, { index: 2, done: 150, total: 100 })).toMatchObject({ done: 100, fraction: 1 });
  });

  it('keeps counts from going backwards when a sample reports a smaller number', () => {
    const p = stableProgress(stableProgress(null, { index: 1, done: 40, total: 80 }), { index: 1, done: 30, total: 80 });
    expect(p.done).toBe(40);
  });

  it('lets the total grow when staged re-tests are queued, and says so, without exceeding 100%', () => {
    let p: StableProgress = stableProgress(null, { index: 3, done: 100, total: 100 });
    expect(p.fraction).toBe(1);
    p = stableProgress(p, { index: 3, done: 100, total: 340 });
    expect(p).toMatchObject({ done: 100, total: 340, base: 100, grew: true });
    expect(p.fraction).toBeCloseTo(100 / 340, 9);
    for (const done of [200, 340]) p = stableProgress(p, { index: 3, done, total: 340 });
    expect(p).toMatchObject({ done: 340, total: 340, fraction: 1 });
  });

  it('starts over for a new generation', () => {
    const old = stableProgress(null, { index: 3, done: 340, total: 340 });
    const next = stableProgress(old, { index: 4, done: 5, total: 60 });
    expect(next).toMatchObject({ index: 4, done: 5, total: 60, base: 60, grew: false });
  });

  it('treats garbage numbers as zero', () => {
    expect(stableProgress(null, { index: 0, done: NaN, total: -4 })).toMatchObject({ done: 0, total: 0, fraction: 0 });
  });
});

describe('partial candidates', () => {
  it('uses the runtime partial marker and never reports them as solved', () => {
    expect(PARTIAL_KEY).toBe(PARTIAL_METRIC);
    const partial = { score: { metrics: { [PARTIAL_METRIC]: 1 }, success: false } } as never;
    expect(isPartial(partial)).toBe(true);
    expect(isPartial({ score: { metrics: {}, success: true } } as never)).toBe(false);
    expect(PARTIAL_LABEL).toBe('Checked on the standard world only');
  });
});
