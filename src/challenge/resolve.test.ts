import { describe, expect, it } from 'vitest';
import type { ChallengeSpec } from '../core';
import { crateLift, sprint } from '../challenges/seed';
import { applyMergePatch, parseSpecPath, resolveChallenge, validateChallenge } from './index';
import { fixtureSpec } from './testkit';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('applyMergePatch (RFC 7386 appendix A vectors)', () => {
  it.each([
    [{ a: 'b' }, { a: 'c' }, { a: 'c' }],
    [{ a: 'b' }, { b: 'c' }, { a: 'b', b: 'c' }],
    [{ a: 'b' }, { a: null }, {}],
    [{ a: 'b', b: 'c' }, { a: null }, { b: 'c' }],
    [{ a: ['b'] }, { a: 'c' }, { a: 'c' }],
    [{ a: 'c' }, { a: ['b'] }, { a: ['b'] }],
    [{ a: { b: 'c' } }, { a: { b: 'd', c: null } }, { a: { b: 'd' } }],
    [{ a: [{ b: 'c' }] }, { a: [1] }, { a: [1] }],
    [['a', 'b'], ['c', 'd'], ['c', 'd']],
    [{ a: 'b' }, ['c'], ['c']],
    [{ a: 'foo' }, null, null],
    [{ a: 'foo' }, 'bar', 'bar'],
    [{ e: null }, { a: 1 }, { e: null, a: 1 }],
    [[1, 2], { a: 'b', c: null }, { a: 'b' }],
    [{}, { a: { bb: { ccc: null } } }, { a: { bb: {} } }],
  ])('%j + %j = %j', (t, p, r) => {
    const before = JSON.stringify(t);
    expect(applyMergePatch(t, p)).toEqual(r);
    expect(JSON.stringify(t)).toBe(before);
  });
  it('skips forbidden keys', () => {
    const out = applyMergePatch({ a: 1 }, JSON.parse('{"__proto__":{"polluted":1},"constructor":{"x":1},"b":2}')) as Record<string, unknown>;
    expect(out).toEqual({ a: 1, b: 2 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('parseSpecPath', () => {
  it.each(['world.gravity.y', 'objects[0].pose.x', 'objects[crate].mass', 'materials.ice.friction', 'terrain[floor].pose.angle'])('accepts %s', (p) => {
    expect(parseSpecPath(p).ok).toBe(true);
  });
  it.each(['', 'a..b', 'objects[0', 'objects[].x', 'objects[a b].x', '__proto__.x', 'a.constructor', 'a[prototype]', 'formatVersion', 'variations.count', 'simulation.timestep', 'a.b.c.d.e.f.g.h.i.j.k.l.m.n.o.p.q', 'x'.repeat(300), 'a;b', 'a.b()'])('rejects %j', (p) => {
    expect(parseSpecPath(p).ok).toBe(false);
  });
});

describe('resolveChallenge', () => {
  it('variationIndex 0 is nominal (deep copy)', () => {
    const r = resolveChallenge(sprint, { seed: 123, variationIndex: 0 });
    expect(r).toEqual(clone(sprint));
    expect(r).not.toBe(sprint);
  });
  it('is deterministic per (seed, variationIndex) and varies across them', () => {
    const a = resolveChallenge(crateLift, { seed: 5, variationIndex: 1 });
    const b = resolveChallenge(crateLift, { seed: 5, variationIndex: 1 });
    expect(a).toEqual(b);
    const c = resolveChallenge(crateLift, { seed: 5, variationIndex: 2 });
    const d = resolveChallenge(crateLift, { seed: 6, variationIndex: 1 });
    const mass = (s: ChallengeSpec) => s.objects.find((o) => o.id === 'crate')!.mass;
    expect(mass(a)).not.toBe(mass(c));
    expect(mass(a)).not.toBe(mass(d));
    expect(validateChallenge(a).ok).toBe(true);
  });
  it('samples within distributions, applies relative offsets, leaves input untouched', () => {
    const before = JSON.stringify(crateLift);
    // the declared ranges (crate mass ±20 % of nominal, x offset −0.2…+0.3 relative)
    const massRange = crateLift.variations.params.find((p) => p.path === 'objects[crate].mass')!.distribution as { min: number; max: number };
    const nominal = crateLift.objects.find((o) => o.id === 'crate')!;
    expect(massRange.min).toBeCloseTo(nominal.mass! * 0.8, 9);
    expect(massRange.max).toBeCloseTo(nominal.mass! * 1.2, 9);
    for (let i = 1; i <= 50; i++) {
      const r = resolveChallenge(crateLift, { seed: 99, variationIndex: i });
      const crate = r.objects.find((o) => o.id === 'crate')!;
      expect(crate.mass).toBeGreaterThanOrEqual(massRange.min);
      expect(crate.mass).toBeLessThanOrEqual(massRange.max);
      expect(crate.pose.x).toBeGreaterThanOrEqual(nominal.pose.x - 0.2 - 1e-9);
      expect(crate.pose.x).toBeLessThanOrEqual(nominal.pose.x + 0.3 + 1e-9);
      expect(r.materials.cargo.friction).toBeGreaterThanOrEqual(0.4);
    }
    expect(JSON.stringify(crateLift)).toBe(before);
  });
  it('params are sampled independently (adding one does not reshuffle others)', () => {
    const s1 = clone(crateLift);
    const s2 = clone(crateLift);
    s2.variations.params.push({ path: 'world.gravity.y', distribution: { type: 'uniform', min: -10, max: -9 } });
    const a = resolveChallenge(s1, { seed: 1, variationIndex: 3 });
    const b = resolveChallenge(s2, { seed: 1, variationIndex: 3 });
    expect(b.objects[1].mass).toBe(a.objects[1].mass);
    expect(b.world.gravity.y).not.toBe(-9.81);
  });
  it('clamps samples to the field range and reverts samples that break the spec', () => {
    const s = fixtureSpec({
      variations: {
        count: 2, params: [
          { path: 'materials.cargo.friction', distribution: { type: 'uniform', min: -5, max: -1 } },
          { path: 'objects[crate].pose.x', distribution: { type: 'choice', values: [9000] } },
          { path: 'objects[ball].pose.y', distribution: { type: 'choice', values: [2] } },
        ],
      },
    } as Partial<ChallengeSpec>);
    expect(validateChallenge(s).ok).toBe(true);
    const r = resolveChallenge(s, { seed: 1, variationIndex: 1 });
    expect(r.materials.cargo.friction).toBe(0);
    expect(r.objects[0].pose.x).toBe(3); // out of world → kept nominal
    expect(r.objects[1].pose.y).toBe(2);
    expect(validateChallenge(r).ok).toBe(true);
  });
  it('applies difficulty levels before variations; unknown level throws', () => {
    const r = resolveChallenge(sprint, { seed: 1, variationIndex: 0, difficulty: 'muddy' });
    expect(r.materials.ground.friction).toBe(0.35);
    expect(r.build.limits.maxMotors).toBe(2);
    expect(validateChallenge(r).ok).toBe(true);
    const r2 = resolveChallenge(sprint, { seed: 1, variationIndex: 1, difficulty: 'muddy' });
    expect(r2.materials.ground.friction).not.toBe(0.35); // variation overrides
    expect(() => resolveChallenge(sprint, { seed: 1, variationIndex: 0, difficulty: 'nope' })).toThrow(RangeError);
  });
  it('normal distribution respects min/max', () => {
    for (let i = 1; i < 200; i++) {
      const g = resolveChallenge(sprint, { seed: 7, variationIndex: i }).world.gravity.y;
      expect(g).toBeGreaterThanOrEqual(-11);
      expect(g).toBeLessThanOrEqual(-8.5);
    }
  });
});
