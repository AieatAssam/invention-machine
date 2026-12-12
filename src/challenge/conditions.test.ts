import { describe, expect, it } from 'vitest';
import { type ChallengeSpec, type Expr, type ScoreBreakdown } from '../core';
import { createObjectiveTracker, splitSuccessTerms, validateChallenge } from './index';
import { FakeProbe, fixtureSpec } from './testkit';

const m = (name: string) => ({ op: 'measure', name });
const ge = (a: Expr, b: Expr): Expr => ({ op: 'ge', args: [a, b] });
const lt = (a: Expr, b: Expr): Expr => ({ op: 'lt', args: [a, b] });
const le = (a: Expr, b: Expr): Expr => ({ op: 'le', args: [a, b] });
const and = (...args: Expr[]): Expr => ({ op: 'and', args });
const or = (...args: Expr[]): Expr => ({ op: 'or', args });
const heldFor = (seconds: number, arg: Expr): Expr => ({ op: 'heldFor', seconds, args: [arg] });

/** A fixture challenge with one objective and the given success test. */
function specWith(success: Expr): ChallengeSpec {
  return fixtureSpec({
    objectives: [{ id: 'x', label: 'x', expr: m('comX'), goal: 'maximize', weight: 1, normalize: { worst: 0, best: 10 } }],
    metrics: { speedish: { label: 'Speed', unit: 'm/s', expr: m('comVx') } },
    penalties: [{ id: 'mass', label: 'Mass', expr: { op: 'sub', args: [m('mass'), 80] }, weight: 0.01 }],
    success,
  } as Partial<ChallengeSpec>);
}

/** Runs one tracker over the probe values (one entry per step) and returns the finalized score. */
function run(spec: ChallengeSpec, steps: { comX: number; comVx: number }[]): ScoreBreakdown {
  const t = createObjectiveTracker(spec);
  const p = new FakeProbe();
  steps.forEach((st, i) => {
    p.time = i / 60;
    p.setMeasure('comX', st.comX).setMeasure('comVx', st.comVx).setMeasure('mass', 60);
    t.onStep(p);
  });
  return t.finalize(p);
}

/** Same as `run`, but without the per-condition field being read by anybody: the score minus `conditions`. */
function withoutConditions(s: ScoreBreakdown): Omit<ScoreBreakdown, 'conditions' | 'hold'> {
  const { conditions: _c, hold: _h, ...rest } = s;
  return rest;
}

describe('splitSuccessTerms', () => {
  it('flattens conjunctions, keeps disjunctions as any-of, and unwraps hold-for', () => {
    const a = ge(m('comX'), 2);
    const b = lt(m('comVx'), 0.3);
    const c = le(0, m('comVx'));
    expect(splitSuccessTerms(and(a, and(b, c)))).toMatchObject({ terms: [a, b, c], anyOf: false, holdSeconds: null });
    expect(splitSuccessTerms(or(a, b))).toMatchObject({ terms: [a, b], anyOf: true, holdSeconds: null });
    expect(splitSuccessTerms(heldFor(2, and(a, b)))).toMatchObject({ terms: [a, b], anyOf: false, holdSeconds: 2 });
    expect(splitSuccessTerms(heldFor(1, a))).toMatchObject({ terms: [a], anyOf: false, holdSeconds: 1 });
    expect(splitSuccessTerms(a)).toMatchObject({ terms: [a], anyOf: false, holdSeconds: null });
  });

  it('has no terms for a constant success test', () => {
    expect(splitSuccessTerms(true).terms).toEqual([]);
    expect(splitSuccessTerms(false).terms).toEqual([]);
    expect(splitSuccessTerms(undefined).terms).toEqual([]);
  });
});

describe('ScoreBreakdown.conditions', () => {
  it('judges each top-level term of an all-of test, with the measured left-hand value', () => {
    const spec = specWith(and(ge(m('comX'), 2), lt(m('comVx'), 0.3), le(0, m('comVx'))));
    expect(validateChallenge(spec).ok).toBe(true);
    const s = run(spec, [{ comX: 1, comVx: 0.42 }, { comX: 3, comVx: 0.42 }]);
    expect(s.success).toBe(false);
    expect(s.conditions).toMatchObject([
      { met: true, value: 3 },
      { met: false, value: 0.42 },
      { met: true, value: 0.42 },
    ]);
    const solved = run(spec, [{ comX: 3, comVx: 0.2 }]);
    expect(solved.success).toBe(true);
    expect(solved.conditions?.every((c) => c.met)).toBe(true);
  });

  it('reports the hold separately: the longest continuous time all terms held together', () => {
    // 10 steps (1/6 s) of 3, 3 steps of 0, then 40 steps (2/3 s) of 3: the longest run is 40 steps.
    const trace = [
      ...Array.from({ length: 10 }, () => ({ comX: 3, comVx: 0 })),
      ...Array.from({ length: 3 }, () => ({ comX: 0, comVx: 0 })),
      ...Array.from({ length: 40 }, () => ({ comX: 3, comVx: 0 })),
    ];
    const met = run(specWith(heldFor(0.5, and(ge(m('comX'), 2), lt(m('comVx'), 1)))), trace);
    expect(met.success).toBe(true);
    expect(met.hold).toEqual({ seconds: 0.5, heldFor: expect.any(Number), met: true });
    expect(met.hold!.heldFor).toBeCloseTo(40 / 60, 6);
    // each term is judged on its own: both are true at the final step, and no term carries the hold
    expect(met.conditions!.map((c) => c.met)).toEqual([true, true]);
    expect(met.conditions!.every((c) => c.heldFor === undefined)).toBe(true);

    const notYet = run(specWith(heldFor(1, and(ge(m('comX'), 2), lt(m('comVx'), 1)))), trace);
    expect(notYet.success).toBe(false);
    expect(notYet.hold).toEqual({ seconds: 1, heldFor: expect.any(Number), met: false });
    expect(notYet.hold!.heldFor).toBeCloseTo(40 / 60, 6);
    // the terms are true at the end even though the hold is not reached
    expect(notYet.conditions!.every((c) => c.met)).toBe(true);
  });

  it('reports a term that is true at the end but was not held as met, and its time fraction', () => {
    // comX >= 2 is true for the last 2 of 3 steps; the term is judged at the end, the fraction is over the run.
    const spec = specWith(ge(m('comX'), 2));
    const s = run(spec, [{ comX: 0, comVx: 0 }, { comX: 3, comVx: 0 }, { comX: 3, comVx: 0 }]);
    expect(s.conditions).toEqual([{ met: true, value: 3, fraction: 2 / 3 }]);
    expect(s.hold).toBeUndefined();
    const late = run(spec, [{ comX: 3, comVx: 0 }, { comX: 0, comVx: 0 }]);
    expect(late.conditions).toEqual([{ met: false, value: 0, fraction: 0.5 }]);
  });

  it('judges an any-of test term by term; one satisfied term is enough', () => {
    const spec = specWith(or(ge(m('comX'), 10), lt(m('comVx'), 0.5)));
    const s = run(spec, [{ comX: 3, comVx: 0.2 }]);
    expect(s.success).toBe(true);
    expect(s.conditions).toMatchObject([{ met: false, value: 3 }, { met: true, value: 0.2 }]);
    const none = run(spec, [{ comX: 3, comVx: 0.9 }]);
    expect(none.success).toBe(false);
    expect(none.conditions!.map((c) => c.met)).toEqual([false, false]);
  });

  it('is absent for a constant success test', () => {
    expect(run(specWith(true), [{ comX: 1, comVx: 0 }]).conditions).toBeUndefined();
  });

  it('agrees with the success flag: all-of needs every term, any-of needs one, a hold needs the hold', () => {
    const traces = [
      [{ comX: 3, comVx: 0.2 }, { comX: 3, comVx: 0.2 }],
      [{ comX: 1, comVx: 0.2 }, { comX: 3, comVx: 2 }],
    ];
    const cases: { success: Expr; judge: (s: ReturnType<typeof run>) => boolean }[] = [
      { success: and(ge(m('comX'), 2), lt(m('comVx'), 1)), judge: (s) => s.conditions!.every((c) => c.met) },
      { success: or(ge(m('comX'), 2), lt(m('comVx'), 1)), judge: (s) => s.conditions!.some((c) => c.met) },
      { success: heldFor(0.01, and(ge(m('comX'), 2), lt(m('comVx'), 1))), judge: (s) => s.hold!.met },
    ];
    for (const { success, judge } of cases) {
      for (const trace of traces) {
        const s = run(specWith(success), trace);
        expect(s.conditions!.length).toBeGreaterThan(0);
        expect(s.success).toBe(judge(s));
      }
    }
  });

  it('never changes fitness, the other score fields, or determinism', () => {
    const trace = [{ comX: 1, comVx: 0.9 }, { comX: 4, comVx: 0.1 }, { comX: 5, comVx: 0.1 }];
    const success = and(ge(m('comX'), 2), lt(m('comVx'), 0.3));
    const withConditions = run(specWith(success), trace);
    // The same challenge with a constant success test: nothing reads conditions, success is simply true.
    const plain = run(specWith(true), trace);
    expect(withoutConditions(withConditions)).toEqual({ ...withoutConditions(plain), success: withConditions.success });
    expect(Object.is(withConditions.fitness, plain.fitness)).toBe(true);
    expect(JSON.stringify(withConditions.objectives)).toBe(JSON.stringify(plain.objectives));
    expect(JSON.stringify(withConditions.metrics)).toBe(JSON.stringify(plain.metrics));
    // two independent trackers on the same trace agree bit for bit, conditions included
    expect(JSON.stringify(run(specWith(success), trace))).toBe(JSON.stringify(withConditions));
    // a reset tracker reproduces the same judgement
    const t = createObjectiveTracker(specWith(success));
    const p = new FakeProbe();
    const feed = () => trace.forEach((st, i) => { p.time = i / 60; p.setMeasure('comX', st.comX).setMeasure('comVx', st.comVx).setMeasure('mass', 60); t.onStep(p); });
    feed();
    const first = t.finalize(p);
    t.reset();
    feed();
    expect(JSON.stringify(t.finalize(p))).toBe(JSON.stringify(first));
  });
});
