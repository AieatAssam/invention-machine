import { describe, expect, it } from 'vitest';
import { DISQUALIFIED_FITNESS, type ChallengeSpec } from '../core';
import { bridge, crateLift, sprint } from '../challenges/seed';
import { createObjectiveTracker, normalizeObjective, validateChallenge } from './index';
import { FakeProbe, fixtureSpec } from './testkit';

const m = (name: string) => ({ op: 'measure', name });

function scoringSpec(): ChallengeSpec {
  return fixtureSpec({
    objectives: [
      { id: 'a', label: 'A', expr: m('comX'), goal: 'maximize', weight: 3, normalize: { worst: 0, best: 10 } },
      { id: 'b', label: 'B', expr: m('energyUsed'), goal: 'minimize', weight: 1, normalize: { worst: 100, best: 0 } },
    ],
    metrics: { peak: { label: 'Peak x', expr: { op: 'maxOver', args: [m('comX')] } } },
    penalties: [
      { id: 'heavy', label: 'Too heavy', expr: { op: 'sub', args: [m('mass'), 50] }, weight: 0.01 },
      { id: 'never', label: 'Negative', expr: -5, weight: 100 },
    ],
    disqualify: [{ id: 'fell', label: 'Fell off', when: { op: 'lt', args: [m('minY'), -5] } }],
    success: { op: 'ge', args: [m('comX'), 5] },
  } as Partial<ChallengeSpec>);
}

describe('normalizeObjective', () => {
  it('maps worst→0, best→1, clamped, both directions', () => {
    expect(normalizeObjective(5, 0, 10)).toBe(0.5);
    expect(normalizeObjective(-1, 0, 10)).toBe(0);
    expect(normalizeObjective(11, 0, 10)).toBe(1);
    expect(normalizeObjective(25, 100, 0)).toBe(0.75);
    expect(normalizeObjective(NaN, 0, 1)).toBe(0);
    expect(normalizeObjective(1, 1, 1)).toBe(0);
  });
});

describe('createObjectiveTracker', () => {
  it('computes fitness = Σw·n/Σw − Σ p·max(0,e)', () => {
    const spec = scoringSpec();
    expect(validateChallenge(spec).ok).toBe(true);
    const t = createObjectiveTracker(spec);
    const p = new FakeProbe();
    for (let i = 0; i <= 10; i++) {
      p.time = i * 0.1;
      p.setMeasure('comX', i * 0.8).setMeasure('energyUsed', i * 4).setMeasure('mass', 60);
      expect(t.onStep(p)).toBeNull();
    }
    p.setMeasure('comX', 6); // final instantaneous value
    const s = t.finalize(p);
    expect(s.objectives).toEqual({ a: 6, b: 40 });
    expect(s.normalized.a).toBeCloseTo(0.6);
    expect(s.normalized.b).toBeCloseTo(0.6);
    expect(s.penalties.heavy).toBeCloseTo(0.1);
    expect(s.penalties.never).toBe(0);
    expect(s.metrics.peak).toBe(8);
    expect(s.fitness).toBeCloseTo((3 * 0.6 + 1 * 0.6) / 4 - 0.1, 9);
    expect(s.success).toBe(true);
    expect(s.disqualified).toBeNull();
    expect(s.nonFiniteValues).toBeUndefined();
    expect(t.steps).toBe(11);
  });

  it('disqualifies on the first step the condition holds and stays disqualified', () => {
    const t = createObjectiveTracker(scoringSpec());
    const p = new FakeProbe().setMeasure('comX', 10);
    expect(t.onStep(p)).toBeNull();
    p.setMeasure('minY', -6);
    expect(t.onStep(p)).toBe('fell');
    p.setMeasure('minY', 0);
    expect(t.onStep(p)).toBe('fell');
    const s = t.finalize(p);
    expect(s.fitness).toBe(DISQUALIFIED_FITNESS);
    expect(s.success).toBe(false);
    expect(s.disqualified).toEqual({ id: 'fell', label: 'Fell off' });
    expect(s.objectives.a).toBe(10); // still reported
  });

  it('checks disqualification at finalize too, and supports reset', () => {
    const t = createObjectiveTracker(scoringSpec());
    const p = new FakeProbe().setMeasure('minY', -9);
    expect(t.finalize(p).disqualified?.id).toBe('fell');
    t.reset();
    p.setMeasure('minY', 0);
    expect(t.finalize(p).disqualified).toBeNull();
  });

  it('reports sanitised non-finite values', () => {
    const t = createObjectiveTracker(scoringSpec());
    const p = new FakeProbe().setMeasure('comX', NaN);
    t.onStep(p);
    const s = t.finalize(p);
    expect(s.objectives.a).toBe(0);
    expect(s.nonFiniteValues).toBeGreaterThan(0);
    expect(Number.isFinite(s.fitness)).toBe(true);
  });

  it('throws for specs with invalid expressions (programmer error)', () => {
    const spec = scoringSpec();
    spec.success = { op: 'posX', ref: 'machine' };
    expect(() => createObjectiveTracker(spec)).toThrow(/invalid expressions/);
  });

  it('onStep is cheap', () => {
    const t = createObjectiveTracker(bridge);
    const p = new FakeProbe().setKin('object:roller', { x: 1, y: 0 }).setKin('object:block', { x: 2, y: 1 });
    const t0 = performance.now();
    for (let i = 0; i < 60 * 60 * 20; i++) { p.time = i / 60; t.onStep(p); }
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});

describe('seed anti-exploit scoring', () => {
  it('sprint: flinging a part forward scores nothing; real progress scores', () => {
    const fling = createObjectiveTracker(sprint);
    const p = new FakeProbe().setMeasure('minX', 1).setMeasure('comX', 2.5).setMeasure('maxX', 4).setMeasure('uprightness', 1);
    fling.onStep(p);
    p.setMeasure('maxX', 40).setMeasure('comX', 6); // one part thrown far, rear stays
    fling.onStep(p);
    const s1 = fling.finalize(p);
    expect(s1.objectives.distance).toBe(0);
    expect(s1.success).toBe(false);

    const drive = createObjectiveTracker(sprint);
    const q = new FakeProbe().setMeasure('uprightness', 1);
    for (let i = 0; i <= 20; i++) { q.setMeasure('minX', 1 + i).setMeasure('comX', 2.5 + i).setMeasure('maxX', 4 + i); drive.onStep(q); }
    const s2 = drive.finalize(q);
    expect(s2.objectives.distance).toBe(20);
    expect(s2.success).toBe(true);
    expect(s2.fitness).toBeGreaterThan(0.5);
  });
  it('sprint: launching or leaving the world disqualifies', () => {
    const t = createObjectiveTracker(sprint);
    const p = new FakeProbe().setMeasure('minX', 1).setMeasure('maxX', 3);
    expect(t.onStep(p.setMeasure('minY', 7))).toBe('launched');
    const t2 = createObjectiveTracker(sprint);
    expect(t2.onStep(new FakeProbe().setMeasure('minX', 1).setMeasure('maxX', 57.5))).toBe('out-of-bounds');
  });
  it('crate-lift: holding the crate in the deck zone without resting on the platform does not count', () => {
    const t = createObjectiveTracker(crateLift);
    const p = new FakeProbe().setKin('object:crate', { x: 7.2, y: 1.9 }).setKin('region:deck', { x: 7.2, y: 1.9 });
    p.setIn('object:crate', 'deck', true);
    for (let i = 0; i < 600; i++) { p.time = i / 60; p.dt = 1 / 60; t.onStep(p); }
    let s = t.finalize(p);
    expect(s.objectives.resting).toBe(0);
    expect(s.success).toBe(false);
    p.setTouch('object:crate', 'object:platform', true);
    const t2 = createObjectiveTracker(crateLift);
    for (let i = 0; i < 180; i++) { p.time = i / 60; t2.onStep(p); }
    s = t2.finalize(p);
    expect(s.objectives.resting).toBeCloseTo(3, 6);
    expect(s.success).toBe(true);
  });
  it('gap-bridge: a wheel that falls into the gap scores no crossing progress', () => {
    const t = createObjectiveTracker(bridge);
    const p = new FakeProbe().setKin('object:roller', { x: 2, y: -7 }).setKin('object:block', { x: 2, y: 0 });
    t.onStep(p);
    expect(t.finalize(p).objectives.crossing).toBe(0);
  });
});
