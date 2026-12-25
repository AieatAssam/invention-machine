import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { SEED_CHALLENGES } from '../challenges/seed';
import {
  compileExpression, decodeChallengeFromFragment, encodeChallengeToFragment, OP_LIST, parseChallengeJson,
  parsePackJson, resolveChallenge, validateChallenge, validatePack,
} from './index';
import { FakeProbe, fixtureSpec } from './testkit';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const time = <T,>(fn: () => T, ms: number): T => {
  const t0 = performance.now();
  const r = fn();
  expect(performance.now() - t0).toBeLessThan(ms);
  return r;
};

describe('fuzz: untrusted input never throws or hangs', () => {
  it('arbitrary values → validateChallenge / validatePack', async () => {
    await fc.assert(fc.property(fc.anything({ maxDepth: 6, withObjectString: true, withNullPrototype: true, withBigInt: true, withDate: true, withMap: true, withSet: true, withTypedArray: true, withSparseArray: true }), (v) => {
      const r = time(() => validateChallenge(v), 200);
      expect(r.ok).toBe(false);
      expect(Array.isArray(r.issues)).toBe(true);
      time(() => validatePack(v), 200);
    }), { numRuns: 400 });
  });
  it('arbitrary JSON text → parse entry points and fragment decoder', async () => {
    await fc.assert(fc.property(fc.oneof(fc.json({ maxDepth: 5 }), fc.string({ maxLength: 300 }), fc.string({ unit: 'binary', maxLength: 200 })), (t) => {
      time(() => parseChallengeJson(t), 200);
      time(() => parsePackJson(t), 200);
      time(() => decodeChallengeFromFragment(t), 200);
      time(() => decodeChallengeFromFragment('c1.' + t.replace(/[^A-Za-z0-9_-]/g, '')), 200);
    }), { numRuns: 400 });
  });
  it('random mutations of a valid spec never throw', async () => {
    const base = fixtureSpec();
    const keys = (v: any): string[] => (v && typeof v === 'object' ? Object.keys(v) : []);
    await fc.assert(fc.property(fc.array(fc.tuple(fc.nat(), fc.nat(), fc.jsonValue({ maxDepth: 3 })), { maxLength: 4 }), (muts) => {
      const s: any = clone(base);
      for (const [a, b, v] of muts) {
        const k1 = keys(s)[a % keys(s).length];
        const inner = s[k1];
        const ks = keys(inner);
        if (ks.length) inner[ks[b % ks.length]] = v; else s[k1] = v;
      }
      time(() => validateChallenge(s), 300);
    }), { numRuns: 300 });
  });
});

describe('fuzz: valid specs round-trip through the fragment codec', () => {
  it('resolved seed variants with arbitrary unicode text', async () => {
    await fc.assert(fc.property(
      fc.constantFrom(...SEED_CHALLENGES), fc.nat(), fc.nat(8), fc.string({ maxLength: 200, unit: 'grapheme' }), fc.string({ maxLength: 50 }),
      (c, seed, vi, desc, title) => {
        const s = resolveChallenge(c, { seed, variationIndex: vi });
        s.description = desc;
        s.title = title.length ? title : 'x';
        const v = validateChallenge(s);
        expect(v.ok, JSON.stringify(v.issues)).toBe(true);
        const d = decodeChallengeFromFragment(encodeChallengeToFragment(v.spec!));
        expect(d.ok).toBe(true);
        expect(d.spec).toEqual(clone(v.spec));
      },
    ), { numRuns: 60 });
  });
});

describe('fuzz: random expressions', () => {
  const spec = fixtureSpec();
  const refs = ['machine', 'object:crate', 'object:ball', 'region:goal', 'mount:anchor', 'tag:cargo', 'terrain', '$item', 'object:nope'];
  // Random (often ill-typed) expression trees drawn from the operator registry.
  const exprArb: fc.Arbitrary<unknown> = fc.letrec<{ e: unknown }>((tie) => ({
    e: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      fc.double({ min: -1e6, max: 1e6, noNaN: true }),
      fc.boolean(),
      fc.record({
        op: fc.constantFrom(...OP_LIST.map((d) => d.op)),
        args: fc.array(tie('e'), { maxLength: 3 }),
        ref: fc.constantFrom(...refs),
        a: fc.constantFrom(...refs),
        b: fc.constantFrom(...refs),
        region: fc.constantFrom('goal', 'zone', 'nope'),
        tag: fc.constantFrom('cargo', 'round'),
        joint: fc.constant('hinge'),
        name: fc.constantFrom('comX', 'mass', 'gravity', 'pi'),
        seconds: fc.double({ min: 0.01, max: 5, noNaN: true }),
        t: fc.double({ min: 0, max: 5, noNaN: true }),
        tolerance: fc.constant(0.1),
        side: fc.constant('minX'),
        path: fc.constant({ type: 'circle', center: { x: 0, y: 0 }, radius: 1 }),
      }, { requiredKeys: ['op'] }),
    ),
  })).e;

  it('compile never throws; compiled expressions always yield finite numbers or booleans', async () => {
    let compiled = 0;
    await fc.assert(fc.property(exprArb, fc.array(fc.double({ noNaN: false }), { minLength: 6, maxLength: 6 }), (e, nums) => {
      const r = compileExpression(e, spec);
      if (!r.ok) { expect(r.issues.length).toBeGreaterThan(0); return; }
      compiled++;
      const p = new FakeProbe();
      p.setKin('machine', { x: nums[0], y: nums[1], vx: nums[2] }).setKin('object:crate', { x: nums[3], y: nums[4] }).setMeasure('comX', nums[5]);
      for (let i = 0; i < 5; i++) { p.time = i * 0.1; p.dt = 0.1; r.compiled.step(p); }
      const v = r.compiled.value(p);
      if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
      else expect(typeof v).toBe('boolean');
    }), { numRuns: 1500 });
    expect(compiled).toBeGreaterThan(50);
  });
});
