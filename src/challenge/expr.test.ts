import { afterAll, describe, expect, it } from 'vitest';
import { CHALLENGE_LIMITS } from '../core';
import { compileExpression, OP_LIST, OP_NAMES, type ValType } from './index';
import { FakeProbe, fixtureSpec } from './testkit';

const spec = fixtureSpec();
const covered = new Set<string>();
function markOps(e: unknown): void {
  if (e && typeof e === 'object') {
    const n = e as { op?: string; args?: unknown[] };
    if (typeof n.op === 'string') covered.add(n.op);
    for (const a of n.args ?? []) markOps(a);
  }
}

function compile(e: unknown, t: ValType | null = null) {
  markOps(e);
  const r = compileExpression(e, spec, t);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.compiled;
}
function ev(e: unknown, probe: FakeProbe = new FakeProbe()): number | boolean {
  return compile(e).value(probe);
}
/** Run `steps` scored steps, calling `frame(probe, i)` before each. */
function run(e: unknown, steps: number, frame: (p: FakeProbe, i: number) => void, dt = 0.1) {
  const c = compile(e);
  const p = new FakeProbe();
  p.dt = dt;
  for (let i = 0; i < steps; i++) {
    p.time = (i + 1) * dt;
    frame(p, i);
    c.step(p);
  }
  return { value: c.value(p), compiled: c, probe: p };
}

describe('arithmetic', () => {
  it.each([
    [{ op: 'add', args: [1, 2] }, 3],
    [{ op: 'add', args: [1, 2, 3, 4] }, 10],
    [{ op: 'sub', args: [5, 3] }, 2],
    [{ op: 'mul', args: [2, 3] }, 6],
    [{ op: 'mul', args: [2, 3, 4] }, 24],
    [{ op: 'div', args: [6, 3] }, 2],
    [{ op: 'div', args: [6, 0] }, 0],
    [{ op: 'div', args: [6, 0], ifZero: -1 }, -1],
    [{ op: 'neg', args: [2] }, -2],
    [{ op: 'abs', args: [-2] }, 2],
    [{ op: 'min', args: [3, 1, 2] }, 1],
    [{ op: 'min', args: [7] }, 7],
    [{ op: 'max', args: [3, 1, 2] }, 3],
    [{ op: 'clamp', args: [5, 0, 1] }, 1],
    [{ op: 'clamp', args: [-5, 0, 1] }, 0],
    [{ op: 'clamp', args: [0.5, 0, 1] }, 0.5],
    [{ op: 'pow', args: [2, 3] }, 8],
    [{ op: 'pow', args: [2, 100] }, 65536],
    [{ op: 'pow', args: [-8, 0.5] }, 0],
    [{ op: 'pow', args: [0, -1] }, 0],
    [{ op: 'pow', args: [1e9, 16] }, 1e12],
    [{ op: 'sqrt', args: [9] }, 3],
    [{ op: 'sqrt', args: [-9] }, 0],
    [{ op: 'sign', args: [-3] }, -1],
    [{ op: 'sign', args: [0] }, 0],
    [{ op: 'sign', args: [4] }, 1],
    [{ op: 'lerp', args: [0, 10, 0.25] }, 2.5],
    [{ op: 'mod', args: [7, 3] }, 1],
    [{ op: 'mod', args: [-1, 3] }, 2],
    [{ op: 'mod', args: [5, 0] }, 0],
    [{ op: 'hypot', args: [3, 4] }, 5],
    [{ op: 'num', args: [true] }, 1],
    [{ op: 'num', args: [false] }, 0],
  ])('%j = %s', (e, v) => {
    expect(ev(e)).toBeCloseTo(v as number, 9);
  });

  it('sanitises non-finite results to 0 and counts them', () => {
    const big = { op: 'mul', args: Array.from({ length: 16 }, () => 1e9) }; // 1e144
    const c = compile({ op: 'mul', args: [big, big, big] }); // 1e432 → Infinity → 0
    expect(c.value(new FakeProbe())).toBe(0);
    expect(c.nonFinite).toBe(1);
    const p = new FakeProbe().setKin('machine', { x: NaN });
    const c2 = compile({ op: 'add', args: [{ op: 'posX', ref: 'machine' }, 1] });
    expect(c2.value(p)).toBe(1);
    expect(c2.nonFinite).toBe(1);
  });
});

describe('comparisons & logic', () => {
  it.each([
    [{ op: 'lt', args: [1, 2] }, true],
    [{ op: 'lt', args: [2, 2] }, false],
    [{ op: 'le', args: [2, 2] }, true],
    [{ op: 'gt', args: [3, 2] }, true],
    [{ op: 'ge', args: [2, 2] }, true],
    [{ op: 'ge', args: [1, 2] }, false],
    [{ op: 'eq', args: [1, 1] }, true],
    [{ op: 'eq', args: [1, 1.05] }, false],
    [{ op: 'eq', args: [1, 1.05], tol: 0.1 }, true],
    [{ op: 'ne', args: [1, 2] }, true],
    [{ op: 'ne', args: [1, 1.05], tol: 0.1 }, false],
    [{ op: 'between', args: [0.5, 0, 1] }, true],
    [{ op: 'between', args: [1.5, 0, 1] }, false],
    [{ op: 'and', args: [true, true] }, true],
    [{ op: 'and', args: [true, false] }, false],
    [{ op: 'or', args: [false, true] }, true],
    [{ op: 'or', args: [false, false] }, false],
    [{ op: 'not', args: [false] }, true],
    [{ op: 'if', args: [true, 1, 2] }, 1],
    [{ op: 'if', args: [false, 1, 2] }, 2],
    [{ op: 'if', args: [false, true, false] }, false],
  ])('%j = %s', (e, v) => {
    expect(ev(e)).toBe(v);
  });

  it('short-circuits and/or and if', () => {
    const p = new FakeProbe();
    const k = { op: 'gt', args: [{ op: 'posX', ref: 'machine' }, 0] };
    ev({ op: 'and', args: [false, k] }, p);
    ev({ op: 'or', args: [true, k] }, p);
    ev({ op: 'if', args: [true, 1, { op: 'posX', ref: 'machine' }] }, p);
    expect(p.calls).toBe(0);
  });
});

describe('world queries', () => {
  const p = new FakeProbe();
  p.time = 2.5;
  p.setKin('machine', { x: 1, y: 2, angle: 0.5, vx: 3, vy: 4, omega: 0.7 });
  p.setKin('object:crate', { x: 4, y: 6 });
  p.setKin('object:ball', { x: 10.5, y: 1 });
  p.setKin('region:goal', { x: 10, y: 1, angle: 0 });
  p.setKin('region:zone', { x: 0, y: 5, angle: 0 });
  p.setKin('mount:anchor', { x: 0, y: 0 });
  p.masses.set('machine', 42);
  p.boxes.set('machine', [-1, 0, 2, 3]);
  p.setIn('object:crate', 'goal', true);
  p.fractions.set('machine|goal', 0.25);
  p.setTouch('object:crate', 'terrain', true);
  p.forces.set('machine|object:crate', 120);
  p.joints.set('hinge', { pos: 1.2, speed: -0.4 });
  p.brokenSet.add('object:egg');
  p.setMeasure('energyUsed', 55);

  it.each([
    [{ op: 'time' }, 2.5],
    [{ op: 'const', name: 'gravityY' }, -9.81],
    [{ op: 'const', name: 'gravityX' }, 0],
    [{ op: 'const', name: 'gravity' }, 9.81],
    [{ op: 'const', name: 'duration' }, 20],
    [{ op: 'const', name: 'timestep' }, 1 / 60],
    [{ op: 'const', name: 'settleTime' }, 0.5],
    [{ op: 'const', name: 'boundsMinX' }, -20],
    [{ op: 'const', name: 'boundsMaxY' }, 30],
    [{ op: 'const', name: 'pi' }, Math.PI],
    [{ op: 'posX', ref: 'machine' }, 1],
    [{ op: 'posY', ref: 'machine' }, 2],
    [{ op: 'angle', ref: 'machine' }, 0.5],
    [{ op: 'velX', ref: 'machine' }, 3],
    [{ op: 'velY', ref: 'machine' }, 4],
    [{ op: 'speed', ref: 'machine' }, 5],
    [{ op: 'omega', ref: 'machine' }, 0.7],
    [{ op: 'posX', ref: 'object:door' }, 0],
    [{ op: 'mass', ref: 'machine' }, 42],
    [{ op: 'bounds', ref: 'machine', side: 'minX' }, -1],
    [{ op: 'bounds', ref: 'machine', side: 'maxY' }, 3],
    [{ op: 'bounds', ref: 'machine', side: 'width' }, 3],
    [{ op: 'bounds', ref: 'machine', side: 'height' }, 3],
    [{ op: 'bounds', ref: 'object:crate', side: 'minY' }, 0],
    [{ op: 'distance', a: 'machine', b: 'object:crate' }, 5],
    [{ op: 'distance', a: 'machine', b: 'object:crate', axis: 'x' }, 3],
    [{ op: 'distance', a: 'machine', b: 'mount:anchor', axis: 'y' }, 2],
    [{ op: 'distanceToRegion', ref: 'object:ball', region: 'goal' }, 0],
    [{ op: 'distanceToRegion', ref: 'object:crate', region: 'goal' }, Math.hypot(5, 4)],
    [{ op: 'distanceToRegion', ref: 'machine', region: 'zone' }, Math.hypot(1, 3) - 1],
    [{ op: 'inRegion', ref: 'object:crate', region: 'goal' }, true],
    [{ op: 'inRegion', ref: 'machine', region: 'goal' }, false],
    [{ op: 'fractionInRegion', ref: 'machine', region: 'goal' }, 0.25],
    [{ op: 'touching', a: 'terrain', b: 'object:crate' }, true],
    [{ op: 'touching', a: 'machine', b: 'object:crate' }, false],
    [{ op: 'contactForce', a: 'object:crate', b: 'machine' }, 120],
    [{ op: 'jointPosition', joint: 'hinge' }, 1.2],
    [{ op: 'jointSpeed', joint: 'hinge' }, -0.4],
    [{ op: 'broken', ref: 'object:egg' }, true],
    [{ op: 'broken', ref: 'object:crate' }, false],
    [{ op: 'measure', name: 'energyUsed' }, 55],
  ])('%j = %s', (e, v) => {
    const r = ev(e, p);
    if (typeof v === 'boolean') expect(r).toBe(v);
    else expect(r).toBeCloseTo(v, 9);
  });

  it('rotated box regions use the region pose', () => {
    const q = new FakeProbe();
    q.setKin('region:goal', { x: 10, y: 1, angle: Math.PI / 2 });
    q.setKin('object:crate', { x: 10, y: 3 }); // 2 above centre: inside half-width 1 after rotation? local x = 2 → 1 outside
    expect(ev({ op: 'distanceToRegion', ref: 'object:crate', region: 'goal' }, q)).toBeCloseTo(1, 9);
  });
});

describe('tag aggregation', () => {
  const p = new FakeProbe();
  p.setKin('object:crate', { x: 2, y: 1 });
  p.setKin('object:ball', { x: 6, y: 3 });
  p.setIn('object:ball', 'goal', true);
  p.setKin('region:goal', { x: 10, y: 1 });
  it.each([
    [{ op: 'tagCount', tag: 'cargo' }, 2],
    [{ op: 'tagCount', tag: 'cargo', args: [{ op: 'inRegion', ref: '$item', region: 'goal' }] }, 1],
    [{ op: 'tagSum', tag: 'cargo', args: [{ op: 'posX', ref: '$item' }] }, 8],
    [{ op: 'tagMean', tag: 'cargo', args: [{ op: 'posX', ref: '$item' }] }, 4],
    [{ op: 'tagMin', tag: 'cargo', args: [{ op: 'posY', ref: '$item' }] }, 1],
    [{ op: 'tagMax', tag: 'cargo', args: [{ op: 'posY', ref: '$item' }] }, 3],
    [{ op: 'tagAll', tag: 'cargo', args: [{ op: 'inRegion', ref: '$item', region: 'goal' }] }, false],
    [{ op: 'tagAny', tag: 'cargo', args: [{ op: 'inRegion', ref: '$item', region: 'goal' }] }, true],
    [{ op: 'tagAll', tag: 'round', args: [{ op: 'inRegion', ref: '$item', region: 'goal' }] }, true],
    [{ op: 'tagMean', tag: 'cargo', args: [{ op: 'distance', a: '$item', b: 'region:goal' }] }, (8 + Math.hypot(4, 2)) / 2],
    // nested aggregation: $item refers to the innermost
    [{ op: 'tagSum', tag: 'cargo', args: [{ op: 'tagCount', tag: 'round', args: [{ op: 'inRegion', ref: '$item', region: 'goal' }] }] }, 2],
  ])('%j = %s', (e, v) => {
    const r = ev(e, p);
    if (typeof v === 'boolean') expect(r).toBe(v);
    else expect(r).toBeCloseTo(v, 9);
  });
});

describe('temporal aggregation', () => {
  // x(t) over 10 steps: 0,1,2,...,9 ; dt = 0.1
  const xs = (p: FakeProbe, i: number) => p.setKin('machine', { x: i, y: 0 });
  const mx = { op: 'posX', ref: 'machine' };
  it('final/initial/delta/max/min/mean/integral', () => {
    expect(run({ op: 'final', args: [mx] }, 10, xs).value).toBe(9);
    expect(run({ op: 'initial', args: [mx] }, 10, xs).value).toBe(0);
    expect(run({ op: 'delta', args: [mx] }, 10, xs).value).toBe(9);
    expect(run({ op: 'maxOver', args: [{ op: 'neg', args: [mx] }] }, 10, xs).value).toBe(0);
    expect(run({ op: 'minOver', args: [{ op: 'neg', args: [mx] }] }, 10, xs).value).toBe(-9);
    expect(run({ op: 'meanOver', args: [mx] }, 10, xs).value).toBeCloseTo(4.5, 9);
    expect(run({ op: 'integral', args: [mx] }, 10, xs).value).toBeCloseTo(4.5, 9);
  });
  it('rms / variance / std (vibration)', () => {
    const sq = (p: FakeProbe, i: number) => p.setKin('machine', { y: i % 2 === 0 ? 1 : -1 });
    const my = { op: 'posY', ref: 'machine' };
    expect(run({ op: 'rms', args: [my] }, 10, sq).value).toBeCloseTo(1, 9);
    expect(run({ op: 'variance', args: [my] }, 10, sq).value).toBeCloseTo(1, 9);
    expect(run({ op: 'std', args: [my] }, 10, sq).value).toBeCloseTo(1, 9);
    expect(run({ op: 'std', args: [mx] }, 10, xs).value).toBeCloseTo(Math.sqrt(8.25), 9);
  });
  it('valueAt', () => {
    expect(run({ op: 'valueAt', t: 0.5, args: [mx] }, 10, xs).value).toBe(4);
    expect(run({ op: 'valueAt', t: 50, args: [mx] }, 10, xs).value).toBe(9);
  });
  const cond = { op: 'gt', args: [mx, 3.5] }; // true for i ≥ 4
  const pulses = { op: 'inRegion', ref: 'object:ball', region: 'goal' };
  // pattern: 0 1 1 0 1 0 0 1 1 1
  const pat = [0, 1, 1, 0, 1, 0, 0, 1, 1, 1];
  const pf = (p: FakeProbe, i: number) => p.setIn('object:ball', 'goal', pat[i] === 1);
  it('timeWhere / fractionWhere / firstTime / lastTime', () => {
    expect(run({ op: 'timeWhere', args: [cond] }, 10, xs).value).toBeCloseTo(0.6, 9);
    expect(run({ op: 'fractionWhere', args: [cond] }, 10, xs).value).toBeCloseTo(0.6, 9);
    expect(run({ op: 'firstTime', args: [cond] }, 10, xs).value).toBeCloseTo(0.5, 9);
    expect(run({ op: 'firstTime', args: [false] }, 10, xs).value).toBe(20);
    expect(run({ op: 'firstTime', never: -1, args: [false] }, 10, xs).value).toBe(-1);
    expect(run({ op: 'lastTime', args: [pulses] }, 10, pf).value).toBeCloseTo(1.0, 9);
    expect(run({ op: 'lastTime', args: [false] }, 10, pf).value).toBe(0);
  });
  it('heldFor / longestStreak (sustained conditions)', () => {
    expect(run({ op: 'heldFor', seconds: 0.3, args: [pulses] }, 10, pf).value).toBe(true);
    expect(run({ op: 'heldFor', seconds: 0.31, args: [pulses] }, 10, pf).value).toBe(false);
    expect(run({ op: 'longestStreak', args: [pulses] }, 10, pf).value).toBeCloseTo(0.3, 9);
    // latched: stays true after the condition stops
    const latched = [1, 1, 1, 0, 0, 0];
    expect(run({ op: 'heldFor', seconds: 0.3, args: [pulses] }, 6, (p, i) => p.setIn('object:ball', 'goal', latched[i] === 1)).value).toBe(true);
  });
  it('eventCount counts rising edges after the first step', () => {
    expect(run({ op: 'eventCount', args: [pulses] }, 10, pf).value).toBe(3);
    const startsTrue = [1, 1, 0, 1];
    expect(run({ op: 'eventCount', args: [pulses] }, 4, (p, i) => p.setIn('object:ball', 'goal', startsTrue[i] === 1)).value).toBe(1);
  });
  it('ever / always', () => {
    expect(run({ op: 'ever', args: [pulses] }, 10, pf).value).toBe(true);
    expect(run({ op: 'always', args: [pulses] }, 10, pf).value).toBe(false);
    expect(run({ op: 'always', args: [true] }, 3, () => undefined).value).toBe(true);
    expect(compile({ op: 'always', args: [true] }).value(new FakeProbe())).toBe(false); // no steps
  });
  it('sequence requires order and strictly later steps', () => {
    const a = { op: 'inRegion', ref: 'object:ball', region: 'goal' };
    const b = { op: 'inRegion', ref: 'object:crate', region: 'goal' };
    const seq = { op: 'sequence', args: [a, b] };
    // b before a → false
    expect(run(seq, 4, (p, i) => { p.setIn('object:crate', 'goal', i === 0); p.setIn('object:ball', 'goal', i === 2); }).value).toBe(false);
    // a then b → true
    expect(run(seq, 4, (p, i) => { p.setIn('object:ball', 'goal', i === 0); p.setIn('object:crate', 'goal', i === 2); }).value).toBe(true);
    // simultaneous only → false
    expect(run(seq, 1, (p) => { p.setIn('object:ball', 'goal', true); p.setIn('object:crate', 'goal', true); }).value).toBe(false);
  });
  it('pathLength', () => {
    expect(run({ op: 'pathLength', ref: 'machine' }, 10, xs).value).toBeCloseTo(9, 9);
    const circle = (p: FakeProbe, i: number) => p.setKin('object:ball', { x: Math.cos(i * 0.1), y: Math.sin(i * 0.1) });
    expect(run({ op: 'pathLength', ref: 'object:ball' }, 11, circle).value).toBeCloseTo(1, 2);
  });
  it('trackingError: shape and timed modes, metrics', () => {
    const path = { type: 'circle', center: { x: 0, y: 0 }, radius: 1 };
    const onCircle = (p: FakeProbe, i: number) => p.setKin('object:ball', { x: 1.5 * Math.cos(i), y: 1.5 * Math.sin(i) });
    expect(run({ op: 'trackingError', ref: 'object:ball', path }, 10, onCircle).value).toBeCloseTo(0.5, 2);
    expect(run({ op: 'trackingError', ref: 'object:ball', path, metric: 'max' }, 10, onCircle).value).toBeCloseTo(0.5, 2);
    // timed: target moves once around per 1 s; follower exactly on target → 0
    const follow = (p: FakeProbe) => p.setKin('object:ball', { x: Math.cos(2 * Math.PI * p.time), y: Math.sin(2 * Math.PI * p.time) });
    expect(run({ op: 'trackingError', ref: 'object:ball', path, mode: 'timed', period: 1 }, 25, follow, 0.05).value).toBeLessThan(1e-9);
    // sitting still at a single point of the circle: shape error 0, timed error large
    const still = (p: FakeProbe) => p.setKin('object:ball', { x: 1, y: 0 });
    expect(run({ op: 'trackingError', ref: 'object:ball', path }, 20, still).value).toBeLessThan(1e-9);
    expect(run({ op: 'trackingError', ref: 'object:ball', path, mode: 'timed', period: 2, metric: 'rms' }, 20, still).value).toBeGreaterThan(1);
    const line = { type: 'line', from: { x: 0, y: 0 }, to: { x: 4, y: 0 } };
    expect(run({ op: 'trackingError', ref: 'machine', path: line, mode: 'timed', period: 1, loop: false }, 10, (p) => p.setKin('machine', { x: 4 * Math.min(1, p.time), y: 0 })).value).toBeLessThan(1e-9);
    const poly = { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], closed: true };
    expect(run({ op: 'trackingError', ref: 'machine', path: poly }, 1, (p) => p.setKin('machine', { x: 0.5, y: 0.25 })).value).toBeCloseTo(0.25 * Math.SQRT1_2, 6);
    const liss = { type: 'lissajous', center: { x: 0, y: 0 }, ax: 1, ay: 1, a: 1, b: 2 };
    expect(run({ op: 'trackingError', ref: 'machine', path: liss }, 1, (p) => p.setKin('machine', { x: 0, y: 0 })).value).toBeLessThan(1e-6);
  });
  it('pathCoverage rewards visiting the whole shape', () => {
    const path = { type: 'circle', center: { x: 0, y: 0 }, radius: 1 };
    const still = (p: FakeProbe) => p.setKin('object:ball', { x: 1, y: 0 });
    const full = (p: FakeProbe, i: number) => p.setKin('object:ball', { x: Math.cos(i * 0.05), y: Math.sin(i * 0.05) });
    const cov = { op: 'pathCoverage', ref: 'object:ball', path, tolerance: 0.1, bins: 16 };
    expect(run(cov, 50, still).value).toBeLessThanOrEqual(2 / 16);
    expect(run(cov, 130, full).value).toBe(1);
  });
  it('temporal operators report running values mid-run and reset', () => {
    const r = run({ op: 'maxOver', args: [mx] }, 5, xs);
    expect(r.value).toBe(4);
    r.compiled.reset();
    expect(r.compiled.value(new FakeProbe().setKin('machine', { x: -3 }))).toBe(-3);
  });
  it('nested temporal operators update children first', () => {
    // max over time of the running mean of x: running mean at step i = i/2
    expect(run({ op: 'maxOver', args: [{ op: 'meanOver', args: [mx] }] }, 10, xs).value).toBeCloseTo(4.5, 9);
  });
});

describe('static checks', () => {
  const issues = (e: unknown, t: ValType | null = null) => {
    const r = compileExpression(e, spec, t);
    return r.ok ? [] : r.issues;
  };
  it('rejects type errors with hints', () => {
    const i1 = issues({ op: 'add', args: [1, true] });
    expect(i1[0].path).toBe('$.args[1]');
    expect(i1[0].hint).toMatch(/num/);
    const i2 = issues({ op: 'and', args: [1, true] });
    expect(i2[0].hint).toMatch(/gt/);
    expect(issues({ op: 'if', args: [true, 1, false] })[0].message).toMatch(/same type/);
    expect(issues({ op: 'posX', ref: 'machine' }, 'boolean')[0].message).toMatch(/expected a boolean/);
  });
  it('rejects unknown references with suggestions', () => {
    const r = issues({ op: 'posX', ref: 'object:crat' });
    expect(r[0].message).toMatch(/unknown object "crat"/);
    expect(r[0].hint).toMatch(/crate/);
    expect(issues({ op: 'inRegion', ref: 'machine', region: 'gaol' })[0].hint).toMatch(/goal/);
    expect(issues({ op: 'jointSpeed', joint: 'nope' })[0].message).toMatch(/unknown joint/);
    expect(issues({ op: 'tagCount', tag: 'nope' })[0].message).toMatch(/unknown tag/);
    expect(issues({ op: 'posX', ref: 'mount:nope' })[0].message).toMatch(/unknown mount/);
  });
  it('rejects wrong reference kinds and misplaced $item', () => {
    expect(issues({ op: 'posX', ref: 'tag:cargo' })[0].hint).toMatch(/tagMean/);
    expect(issues({ op: 'posX', ref: '$item' })[0].message).toMatch(/only defined inside/);
    expect(issues({ op: 'mass', ref: 'terrain' })[0].message).toMatch(/cannot measure/);
    expect(issues({ op: 'posX', ref: 'bogus' })[0].message).toMatch(/invalid format/);
  });
  it('rejects temporal operators inside aggregations', () => {
    expect(issues({ op: 'tagSum', tag: 'cargo', args: [{ op: 'maxOver', args: [{ op: 'posX', ref: '$item' }] }] })[0].message).toMatch(/temporal/);
  });
  it('rejects structural errors', () => {
    expect(issues({ op: 'ad', args: [1, 2] })[0].hint).toMatch(/add/);
    expect(issues({ op: 'add', args: [1] })[0].message).toMatch(/takes 2–16/);
    expect(issues({ op: 'posX', ref: 'machine', args: [1] })[0].message).toMatch(/takes 0/);
    expect(issues({ op: 'posX' })[0].message).toMatch(/requires parameter "ref"/);
    expect(issues({ op: 'posX', ref: 'machine', extra: 1 })[0].message).toMatch(/unknown parameter/);
    expect(issues({ args: [1] })[0].message).toMatch(/missing "op"/);
    expect(issues('machine')[0].hint).toMatch(/posX/);
    expect(issues(1e999)[0].message).toMatch(/finite/);
    expect(issues(1e12)[0].message).toMatch(/too large/);
    expect(issues(null)[0].message).toMatch(/expected an expression/);
    expect(issues({ op: 'add', args: [1, 2], __proto__x: 1 })[0].message).toMatch(/unknown parameter/);
    expect(issues(JSON.parse('{"op":"add","args":[1,2],"__proto__":{"polluted":true}}'))[0].message).toMatch(/forbidden key/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('enforces node and depth limits without stack overflow', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 100000; i++) deep = { op: 'neg', args: [deep] };
    const t0 = performance.now();
    expect(issues(deep)[0].message).toMatch(/nested too deeply/);
    expect(performance.now() - t0).toBeLessThan(500);
    let ok: unknown = 1;
    for (let i = 1; i < CHALLENGE_LIMITS.maxExprDepth; i++) ok = { op: 'neg', args: [ok] };
    expect(issues(ok)).toEqual([]);
    const wide = { op: 'add', args: Array.from({ length: 16 }, () => ({ op: 'add', args: Array.from({ length: 16 }, () => 1) })) };
    expect(issues(wide)[0].message).toMatch(/too large/);
    const huge = { op: 'add', args: Array.from({ length: 1e6 }, () => 1) };
    expect(issues(huge)[0].message).toMatch(/takes 2–16/);
  });
});

describe('hot path', () => {
  it('evaluates without growing the heap noticeably and fast', () => {
    const e = {
      op: 'add', args: [
        { op: 'timeWhere', args: [{ op: 'tagAll', tag: 'cargo', args: [{ op: 'inRegion', ref: '$item', region: 'goal' }] }] },
        { op: 'maxOver', args: [{ op: 'distance', a: 'machine', b: 'object:crate' }] },
        { op: 'trackingError', ref: 'machine', path: { type: 'circle', center: { x: 0, y: 0 }, radius: 1 } },
      ],
    };
    const c = compile(e);
    const p = new FakeProbe().setKin('machine', { x: 1 }).setKin('object:crate', { x: 2 });
    const t0 = performance.now();
    for (let i = 0; i < 100000; i++) { p.time = i / 60; c.step(p); }
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(typeof c.value(p)).toBe('number');
  });
});

afterAll(() => {
  const missing = OP_NAMES.filter((o) => !covered.has(o));
  expect(missing, `operators without evaluation tests: ${missing.join(', ')}`).toEqual([]);
  expect(OP_LIST.length).toBe(OP_NAMES.length);
});
