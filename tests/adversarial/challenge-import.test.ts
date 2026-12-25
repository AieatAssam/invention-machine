/**
 * ADVERSARIAL — challenge import security & resource exhaustion:
 * validateChallenge / parseChallengeJson / parsePackJson / decodeChallengeFromFragment,
 * variation paths, difficulty merge-patches, expression cost, worst-case
 * valid challenges, and "anything the validator accepts is safe to simulate".
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { deflateRawSync } from 'node:zlib';
import { Rng, type ChallengeSpec } from '../../src/core';
import {
  createObjectiveTracker, decodeChallengeFromFragment, encodeChallengeToFragment, parseChallengeJson, parsePackJson,
  resolveChallenge, validateChallenge, validatePack,
} from '../../src/challenge';
import { createSimulation } from '../../src/physics';
import { genomeOps } from '../../src/genome';
import { SEED_CHALLENGES } from '../../src/challenges/seed';
import { ctxOf, evalG, genome, plate, ready, resultViolations } from './helpers';

beforeAll(ready);

const protoSnapshot = () => JSON.stringify(Object.getOwnPropertyNames(Object.prototype).sort())
  + String(({} as Record<string, unknown>).polluted) + String(([] as unknown as Record<string, unknown>).polluted);
const PROTO0 = protoSnapshot();
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const crate = SEED_CHALLENGES.find((c) => c.id === 'crate-lift')!;
const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const timed = <T>(f: () => T): [T, number] => { const t0 = performance.now(); const r = f(); return [r, performance.now() - t0]; };

describe('hostile challenge text / packs / share links', () => {
  const texts: [string, string][] = [
    ['proto', '{"__proto__":{"polluted":1},"formatVersion":1}'],
    ['ctor', '{"constructor":{"prototype":{"polluted":1}}}'],
    ['deep nesting 200k', '['.repeat(200000) + ']'.repeat(200000)],
    ['deep object nesting', '{"a":'.repeat(100000) + '1' + '}'.repeat(100000)],
    ['oversize', `{"title":"${'x'.repeat(600 * 1024)}"}`],
    ['laughs', JSON.stringify({ ...clone(crate), objects: Array(5000).fill(clone(crate.objects[1])) })],
    ['lone surrogate', '{"id":"\\ud800"}'],
    ['numbers', '{"formatVersion":1e999,"difficulty":-0,"simulation":{"duration":1e-320}}'],
    ['empty', ''], ['null', 'null'], ['array', '[]'],
  ];
  it.each(texts)('parseChallengeJson(%s) never throws, rejects, stays fast, never pollutes', (_n, text) => {
    const [r, ms] = timed(() => parseChallengeJson(text));
    expect(r.ok).toBe(false);
    expect(ms).toBeLessThan(3000);
    expect(protoSnapshot()).toBe(PROTO0);
  });

  it('packs: hostile headers and huge/duplicate challenge lists never throw', () => {
    const good = clone(crate);
    const cases = [
      '{"packFormatVersion":1,"id":"p","title":"t","challenges":' + JSON.stringify(Array(400).fill({})) + '}',
      JSON.stringify({ packFormatVersion: 1, id: 'p', title: 't', challenges: [good, good] }),
      '{"packFormatVersion":1,"id":"p","title":"t","challenges":{"length":1e9}}',
      '{"packFormatVersion":1,"__proto__":{"polluted":1},"id":"p","title":"t","challenges":[]}',
    ];
    for (const c of cases) {
      const [r, ms] = timed(() => parsePackJson(c));
      expect(r.ok).toBe(false);
      expect(ms).toBeLessThan(5000);
    }
    expect(protoSnapshot()).toBe(PROTO0);
  });

  it('share links: zip bomb, corrupt base64, truncation and bit flips never throw or hang', () => {
    const bomb = 'c1.' + b64url(deflateRawSync(new Uint8Array(200 * 1024 * 1024), { level: 9 }));
    const [rb, msb] = timed(() => decodeChallengeFromFragment(bomb));
    expect(rb.ok).toBe(false);
    expect(msb).toBeLessThan(2000);
    const good = encodeChallengeToFragment(crate);
    expect(decodeChallengeFromFragment('https://x.example/#' + good).ok).toBe(true);
    const rng = new Rng(3);
    for (let i = 0; i < 300; i++) {
      const chars = good.split('');
      const kind = i % 3;
      if (kind === 0) chars.length = rng.int(0, chars.length);
      else if (kind === 1) { for (let k = rng.int(1, 4); k > 0; k--) chars[rng.int(3, chars.length - 1)] = rng.pick('ABCxyz019-_=+/!%'.split('')); }
      else chars.splice(rng.int(3, chars.length - 1), 0, ...'%00\u0000\ud800'.split(''));
      expect(() => decodeChallengeFromFragment(chars.join(''))).not.toThrow();
    }
    expect(decodeChallengeFromFragment('c1.' + 'A'.repeat(2 * 1024 * 1024)).ok).toBe(false);
    expect(decodeChallengeFromFragment(null as unknown as string).ok).toBe(false);
  });

  it('variation paths and difficulty patches cannot smuggle prototype pollution or out-of-range state', () => {
    const vp = (path: string, min = 0, max = 1) => ({ path, distribution: { type: 'uniform', min, max } });
    const rejected: unknown[] = [
      { variations: { count: 2, params: [vp('__proto__.x')] } },
      { variations: { count: 2, params: [vp('constructor.prototype.x')] } },
      { variations: { count: 2, params: [vp('objects[__proto__].mass')] } },
      { variations: { count: 2, params: [vp('objects[99999].mass')] } },
      { variations: { count: 2, params: [vp('simulation.timestep')] } },
      { variations: { count: 2, params: [vp('id')] } },
      { difficultyLevels: [{ id: 'x', label: 'x', patch: JSON.parse('{"__proto__":{"polluted":1}}') }] },
      { difficultyLevels: [{ id: 'x', label: 'x', patch: { simulation: { duration: 1e6 } } }] },
      { difficultyLevels: [{ id: 'x', label: 'x', patch: { objects: null } }] },
      { difficultyLevels: [{ id: 'x', label: 'x', patch: { build: { limits: { maxMotorTorque: 1e12 } } } }] },
      { difficultyLevels: [{ id: 'x', label: 'x', patch: { id: 'other' } }] },
      { difficultyLevels: [{ id: 'x', label: 'x', patch: { success: { op: 'eval', args: ['1'] } } }] },
      { objects: [{ ...clone(crate.objects[1]), color: 'javascript:alert(1)' }] },
      { visual: { description: 'x', accent: 'red;}x{' } },
    ];
    for (const over of rejected) {
      const s = { ...clone(crate), ...(over as object) };
      expect(validateChallenge(s).ok, JSON.stringify(over).slice(0, 120)).toBe(false);
    }
    expect(protoSnapshot()).toBe(PROTO0);
  });

  it('variations that sample far outside physical ranges are clamped to valid specs by resolveChallenge', () => {
    const s = clone(crate) as ChallengeSpec;
    s.variations = { count: 4, params: [
      { path: 'world.gravity.y', distribution: { type: 'uniform', min: -1e6, max: -1e5 } },
      { path: 'objects[crate].mass', distribution: { type: 'uniform', min: -100, max: -50 } },
      { path: 'simulation.duration', distribution: { type: 'uniform', min: 1e3, max: 1e4 } },
    ] };
    const v = validateChallenge(s);
    expect(v.ok).toBe(true);
    for (let vi = 1; vi < 4; vi++) {
      const r = resolveChallenge(v.spec!, { seed: 1, variationIndex: vi });
      expect(validateChallenge(r).ok).toBe(true);
      expect(r.simulation.duration).toBeLessThanOrEqual(60);
      const res = evalG({ ...v.spec!, simulation: { ...v.spec!.simulation, duration: 2 } }, genome([plate('p', 0, 0.3, 0.5, 0.5)]), { variation: vi });
      expect(resultViolations(res)).toEqual([]);
    }
  });
});

describe('anything accepted by validateChallenge is safe to simulate', () => {
  /** Random numeric-leaf corruption of a seed challenge, then: validate → (if ok) resolve → evaluate. */
  it('fuzzed seed challenges either fail validation or evaluate to finite, well-formed results', async () => {
    const extreme = fc.oneof(fc.constantFrom(0, -0, 1e-9, -1e-9, 1e9, -1e9, 1e4, -1e4, 0.5, 400, 1 / 240, 60), fc.double({ min: -1e4, max: 1e4, noNaN: true }));
    await fc.assert(fc.property(fc.integer({ min: 0, max: 2 }), fc.array(fc.tuple(fc.nat(10000), extreme), { minLength: 1, maxLength: 6 }), fc.integer({ min: 0, max: 1e6 }), (ci, edits, seed) => {
      const s = clone(SEED_CHALLENGES[ci]) as unknown as Record<string, unknown>;
      const leaves: [Record<string, unknown>, string][] = [];
      const walk = (o: unknown) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (typeof v === 'number') leaves.push([o as Record<string, unknown>, k]); else walk(v); } };
      walk(s);
      for (const [i, v] of edits) { const [o, k] = leaves[i % leaves.length]; o[k] = v; }
      const v = validateChallenge(s);
      if (!v.ok) return;
      const spec = { ...v.spec!, simulation: { ...v.spec!.simulation, duration: Math.min(1, v.spec!.simulation.duration), settleTime: Math.min(0.25, v.spec!.simulation.settleTime) } };
      const ctx = ctxOf(spec);
      const g = genomeOps.random(ctx, new Rng(seed));
      const r = evalG(spec, g, { seed, variation: seed % 3 });
      expect(resultViolations(r)).toEqual([]);
    }), { numRuns: 60, seed: 777 });
  });
});

// ───────────────────────────── resource exhaustion ─────────────────────────────

/** Largest challenge that still fits the 512 KiB import limit: 120 dynamic objects × 8 shapes in a pile, long polylines, 16 per-step rules. */
function maxSpec(aggDepth: number, rules = 16): ChallengeSpec {
  const spec = clone(SEED_CHALLENGES[0]) as ChallengeSpec;
  spec.id = 'adv-max';
  spec.world.bounds = { min: { x: -6, y: -6 }, max: { x: 58, y: 60 } };
  spec.simulation = { duration: 60, timestep: 1 / 240, settleTime: 0 };
  spec.materials.cargo = { friction: 0.6, restitution: 0.1, density: 300 };
  spec.objects = Array.from({ length: 120 }, (_, i) => ({
    id: `o${i}`, body: 'dynamic' as const, material: 'cargo', tags: ['t'],
    shapes: Array.from({ length: 8 }, (_, k) => ({ type: 'circle' as const, radius: 0.12, offset: { x: (k % 4) * 0.1 - 0.15, y: Math.floor(k / 4) * 0.1 } })),
    pose: { x: 8 + (i % 20) * 0.6, y: 0.3 + Math.floor(i / 20) * 0.45, angle: 0 },
  }));
  spec.terrain = [spec.terrain[0], ...Array.from({ length: 26 }, (_, t) => ({
    id: `p${t}`, material: 'ground', shape: { type: 'polyline' as const, points: Array.from({ length: 400 }, (_, k) => ({ x: -5 + k * 0.15, y: 30 + t * 0.4 + 0.05 * Math.sin(k) })) },
  }))];
  const nest = (d: number): object => (d === 0 ? { op: 'speed', ref: '$item' } : { op: 'tagSum', tag: 't', args: [nest(d - 1)] });
  spec.disqualify = Array.from({ length: rules }, (_, i) => ({ id: `dq${i}`, label: 'dq', when: { op: 'lt', args: [nest(aggDepth), -1 - i] } }));
  spec.variations = { count: 0, params: [] };
  spec.difficultyLevels = [];
  return spec;
}

describe('resource exhaustion by valid challenges', () => {
  it('max-size valid challenge: parse, build and per-step cost are measured and bounded', () => {
    const text = JSON.stringify(maxSpec(1));
    expect(text.length).toBeLessThan(512 * 1024);
    const [v, parseMs] = timed(() => parseChallengeJson(text));
    expect(v.ok).toBe(true);
    const [sim, buildMs] = timed(() => createSimulation(v.spec!, genome([plate('p', 0, 0, 0.4, 0.4)]), { seed: 1 }));
    const tracker = createObjectiveTracker(v.spec!);
    const [, stepMs] = timed(() => { for (let i = 0; i < 120; i++) { sim.step(); tracker.onStep(sim.probe); } });
    sim.dispose();
    const perStep = stepMs / 120;
    // eslint-disable-next-line no-console
    console.info(`[adversarial] max-size challenge: ${(text.length / 1024).toFixed(0)} KiB, parse ${parseMs.toFixed(0)} ms, build ${buildMs.toFixed(0)} ms, ${perStep.toFixed(2)} ms/step → full 60 s @ 1/240 ≈ ${(perStep * 14400 / 1000).toFixed(0)} s per evaluation`);
    expect(parseMs).toBeLessThan(3000);
    expect(buildMs).toBeLessThan(3000);
    expect(perStep).toBeLessThan(60); // regression gate (≈ 5 ms/step measured on the shared 4-core VM)
  });

  // FIXED (D1, was high DoS): tag aggregations may nest and each level multiplies by the tag size (≤ 120 objects),
  // so a 16-rule disqualify list with 3 nested tagSum levels cost ~120³·16 evaluations per step (0.3 s/step;
  // depth 4: 18.8 s/step for ONE rule). The validator now applies a static per-step cost budget over all
  // expressions combined (CHALLENGE_LIMITS.maxExprCost, src/challenge/expr/cost.ts).
  it('validator rejects (or the tracker bounds) nested tag aggregations whose per-step cost explodes', () => {
    const spec = maxSpec(3, 4);
    const v = validateChallenge(spec);
    if (!v.ok) return; // fixed at validation time
    const sim = createSimulation(v.spec!, genome([plate('p', 0, 0, 0.4, 0.4)]), { seed: 1 });
    const tracker = createObjectiveTracker(v.spec!);
    sim.step();
    const [, ms] = timed(() => tracker.onStep(sim.probe));
    sim.dispose();
    expect(ms).toBeLessThan(50);
  });

  // DEFECT (medium): EvalOptions.maxWallMs is only checked every `yieldEvery` (128) steps, so one evaluation
  // overruns its wall budget by up to 128 × (step cost). With a valid heavy challenge (~50 ms/step) a
  // 300 ms budget is overrun by seconds; with the nested-aggregation challenge above by minutes.
  // FIXED (D4): evaluate() now checks the wall clock adaptively (every step once a step costs > ~4 ms).
  // Fixture rebuilt: maxSpec(2, 16) is now rejected by CHALLENGE_LIMITS.maxExprCost, so the heaviest
  // challenge that still validates (maxSpec(1): 120 objects × 8 shapes, 26 × 400-point polylines, 16 rules) is used.
  it('maxWallMs is honoured to within ~1 s even for expensive steps', () => {
    const spec = maxSpec(1, 16); // heavy, valid
    expect(validateChallenge(spec).ok).toBe(true);
    const [r, ms] = timed(() => evalG(spec, genome([plate('p', 0, 0, 0.4, 0.4)]), { maxWallMs: 300 }));
    expect(r.integrity).toContain('timeout');
    expect(ms).toBeLessThan(1300);
    // The heaviest valid challenge costs only a few ms per step on desktop, so also require the overrun to
    // be a handful of steps rather than up to 128 (the old fixed cadence overran by ≈ 0.2–0.5 s here).
    expect(ms).toBeLessThan(420);
  });

  // FIXED (D15, was low): the 512 KiB per-challenge limit was only enforced on raw text; inside a pack (8 MiB) or
  // for validateChallenge(object) it is now measured on the clean copy as compact JSON.
  it('a challenge inside a pack is held to the 512 KiB per-challenge limit', () => {
    const big = maxSpec(1);
    big.terrain = [big.terrain[0], ...Array.from({ length: 110 }, (_, t) => ({
      id: `q${t}`, material: 'ground', shape: { type: 'polyline' as const, points: Array.from({ length: 400 }, (_, k) => ({ x: -5 + k * 0.15, y: 30 + t * 0.15 })) },
    }))];
    const text = JSON.stringify({ packFormatVersion: 1, id: 'p', title: 'p', challenges: [big] });
    expect(text.length).toBeGreaterThan(1024 * 1024);
    expect(text.length).toBeLessThan(8 * 1024 * 1024);
    expect(parsePackJson(text).ok).toBe(false);
    expect(validatePack(JSON.parse(text)).ok).toBe(false);
  });
});
