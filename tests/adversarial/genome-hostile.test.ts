/**
 * ADVERSARIAL — genome parsing, validation, repair and the variation operators
 * against hostile input and very long operator chains.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { GENOME_LIMITS, Rng, type Genome } from '../../src/core';
import { genomeOps, parseGenome, validate, repair, hasErrors } from '../../src/genome';
import { SEED_CHALLENGES } from '../../src/challenges/seed';
import { ctxOf, evalG, fingerprint, genome, motor, plate, ready, resultViolations, revolute, wheel } from './helpers';

beforeAll(ready);

const sprint = SEED_CHALLENGES.find((c) => c.id === 'sprint')!;
const SHORT = { ...sprint, simulation: { ...sprint.simulation, duration: 2 } };
const ctx = ctxOf(SHORT);
const protoSnapshot = () => JSON.stringify(Object.getOwnPropertyNames(Object.prototype).sort()) + String(({} as Record<string, unknown>).polluted);

function car(ids: string[]): Genome {
  const [ch, wl, wr, jl, jr, c, s] = ids;
  return genome([
    plate(ch, 0, -0.55, 1.6, 0.3, { density: 60 }), wheel(wl, -0.6, -0.65, 0.3, { layer: 1 }), wheel(wr, 0.6, -0.65, 0.3, { layer: 1 }),
  ], [
    revolute(jl, ch, wl, { x: -0.6, y: -0.1 }, { x: 0, y: 0 }, { motor: motor(c, 60, 10) }),
    revolute(jr, ch, wr, { x: 0.6, y: -0.1 }, { x: 0, y: 0 }, { motor: motor(c, 60, 10) }),
  ], {
    controllers: [{ id: c, kind: 'neuron', inputs: [{ sensor: s, weight: 0.5 }], bias: -0.8 }],
    sensors: [{ id: s, kind: 'tilt', part: ch }],
  });
}

describe('parseGenome against hostile JSON', () => {
  const before = protoSnapshot();
  const hostile: string[] = [
    '{"__proto__":{"polluted":1},"formatVersion":1,"id":"x","parts":[],"joints":[],"gears":[],"sensors":[],"controllers":[],"lineage":{"parents":[],"generation":0,"operator":"m"}}',
    '{"constructor":{"prototype":{"polluted":1}}}',
    '{"formatVersion":1,"id":"x","parts":[{"__proto__":{"kind":"beam"},"id":"a"}],"joints":[],"gears":[],"sensors":[],"controllers":[],"lineage":{"parents":[],"generation":0,"operator":"m"}}',
    '{"formatVersion":1,"id":"x","meta":{"__proto__":1,"constructor":2},"parts":[],"joints":[],"gears":[],"sensors":[],"controllers":[],"lineage":{"parents":[],"generation":0,"operator":"m"}}',
    `{"parts":${'['.repeat(5000)}${']'.repeat(5000)}}`,
    `{"formatVersion":1,"id":"x","parts":[${Array(100000).fill('{}').join(',')}]}`,
    '{"formatVersion":1,"id":"x","parts":[{"id":"a","kind":"plate","x":1e999,"y":-0,"angle":0,"density":100,"friction":0.5,"restitution":0,"layer":0,"width":1,"height":1}]}',
    '"\\ud800"', 'null', '[]', '1e308', '{"formatVersion":1e308}', '', '{', 'x'.repeat(2 * 1024 * 1024),
  ];
  it.each(hostile.map((h, i) => [i, h] as const))('hostile JSON #%i never throws and never pollutes prototypes', (_i, text) => {
    const t0 = performance.now();
    const r = parseGenome(text);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.issues.some((i) => i.severity === 'error')).toBe(true);
    expect(protoSnapshot()).toBe(before);
  });

  it('accessor / Proxy / cyclic objects never throw out of parse, validate, repair or evaluate', () => {
    const throwing = new Proxy({}, { get() { throw new Error('boom'); }, ownKeys() { throw new Error('boom'); } });
    const cyc: Record<string, unknown> = { formatVersion: 1, id: 'c', joints: [], gears: [], sensors: [], controllers: [] };
    cyc.parts = [cyc]; cyc.lineage = cyc;
    const getter = { ...car(['a', 'b', 'c', 'd', 'e', 'f', 'g']) } as Record<string, unknown>;
    Object.defineProperty(getter, 'parts', { get() { throw new Error('getter'); }, enumerable: true });
    for (const v of [throwing, cyc, getter]) {
      expect(() => parseGenome(v)).not.toThrow();
      expect(() => validate(v as Genome, ctx)).not.toThrow();
      expect(hasErrors(validate(v as Genome, ctx))).toBe(true);
      expect(() => repair(v as Genome, ctx, new Rng(1))).not.toThrow();
    }
    const r = evalG(SHORT, cyc as unknown as Genome);
    expect(r.valid).toBe(false);
    expect(resultViolations(r)).toEqual([]);
  });

  // DEFECT (low): evaluateGenome documents "Never throws for bad genomes", but the pre-validation guard in
  // evaluateGenomeSteps (src/runtime/evaluate.ts, `!Array.isArray(genome.parts)` before any try) reads
  // properties outside a try/catch, so a genome object whose accessors throw (Proxy / getter) escapes as an
  // exception. Not reachable through postMessage (structured clone strips accessors), only by in-process callers.
  it.fails('evaluateGenome does not throw for a genome whose property access throws', () => {
    const throwing = new Proxy({}, { get() { throw new Error('boom'); } });
    expect(() => evalG(SHORT, throwing as Genome)).not.toThrow();
  });

  it('ids that collide with Object.prototype members behave exactly like ordinary ids', () => {
    const normal = car(['ch', 'wl', 'wr', 'jl', 'jr', 'c', 's']);
    const evil = car(['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', '__defineGetter__', 'prototype']);
    expect(validate(evil, ctx).filter((i) => i.severity === 'error')).toEqual([]);
    const parsed = parseGenome(JSON.parse(JSON.stringify(evil)));
    expect(parsed.genome).toBeDefined();
    const a = evalG(SHORT, normal), b = evalG(SHORT, evil);
    expect(b.valid).toBe(true);
    expect(fingerprint({ ...b, genomeId: '' })).toBe(fingerprint({ ...a, genomeId: '' }));
  });

  it('duplicate ids, self-joints, dangling references and unicode ids are rejected', () => {
    const base = car(['ch', 'wl', 'wr', 'jl', 'jr', 'c', 's']);
    const dup = { ...base, parts: [...base.parts, { ...base.parts[1] }] };
    const self = { ...base, joints: [...base.joints, revolute('self', 'ch', 'ch', { x: 0, y: 0 }, { x: 0, y: 0 })] };
    const dangling = { ...base, joints: [...base.joints, revolute('dj', 'ch', 'ghost', { x: 0, y: 0 }, { x: 0, y: 0 })] };
    const uni = car(['ch‮', 'wl', 'wr', 'jl', 'jr', 'c', 's']);
    const ctrlLoop = { ...base, controllers: [{ id: 'c', kind: 'neuron' as const, inputs: [{ sensor: 'c', weight: 1 }], bias: 0 }] };
    for (const g of [dup, self, dangling, uni, ctrlLoop]) {
      expect(hasErrors(validate(g, ctx))).toBe(true);
      expect(evalG(SHORT, g).valid).toBe(false);
    }
  });
});

describe('repair / random / mutate / crossover invariants', () => {
  it('repair(anything) returns null or a genome with zero validation errors', () => {
    fc.assert(fc.property(fc.anything({ maxDepth: 4, withNullPrototype: true, withBigInt: true, withTypedArray: true }), fc.integer(), (junk, s) => {
      const out = repair(junk as Genome, ctx, new Rng(s));
      if (out) expect(validate(out, ctx).filter((i) => i.severity === 'error')).toEqual([]);
    }), { numRuns: 300, seed: 1 });
  });

  it('repair of a valid genome with corrupted numbers yields a valid genome', () => {
    const nasty = fc.constantFrom(NaN, Infinity, -Infinity, -0, 1e308, -1e308, 5e-324, -1e9, 0);
    fc.assert(fc.property(fc.integer({ min: 0, max: 1e6 }), fc.array(fc.tuple(fc.nat(50), nasty), { maxLength: 8 }), (s, edits) => {
      const rng = new Rng(s);
      const g = genomeOps.random(ctx, rng) as unknown as Record<string, unknown>;
      // walk numeric leaves and corrupt some of them
      const leaves: [Record<string, unknown>, string][] = [];
      const walk = (o: unknown) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (typeof v === 'number') leaves.push([o as Record<string, unknown>, k]); else walk(v); } };
      walk(g);
      for (const [i, v] of edits) if (leaves.length) { const [o, k] = leaves[i % leaves.length]; o[k] = v; }
      const out = repair(g as unknown as Genome, ctx, rng);
      if (out) expect(validate(out, ctx).filter((i) => i.severity === 'error')).toEqual([]);
    }), { numRuns: 200, seed: 2 });
  });

  it('300-deep mutate/crossover chains stay valid, bounded and serialisable', () => {
    for (const spec of SEED_CHALLENGES) {
      const c = ctxOf(spec);
      const rng = new Rng(31337);
      let a = genomeOps.random(c, rng), b = genomeOps.random(c, rng);
      let maxBytes = 0;
      for (let i = 0; i < 300; i++) {
        const child = rng.bool(0.3) ? genomeOps.crossover(a, b, c, rng) : genomeOps.mutate(a, c, rng, rng.range(0.05, 1));
        const errs = validate(child, c).filter((x) => x.severity === 'error');
        expect(errs, `${spec.id} step ${i}`).toEqual([]);
        expect(child.parts.length).toBeLessThanOrEqual(Math.min(GENOME_LIMITS.maxParts, spec.build.limits.maxParts));
        expect(child.joints.length).toBeLessThanOrEqual(Math.min(GENOME_LIMITS.maxJoints, spec.build.limits.maxJoints));
        const json = JSON.stringify(child);
        maxBytes = Math.max(maxBytes, json.length);
        expect(parseGenome(json).genome).toBeDefined();
        expect(child.lineage.parents.length).toBeLessThanOrEqual(16);
        b = a; a = child;
      }
      expect(maxBytes).toBeLessThan(64 * 1024);
    }
  });

  it('operators never mutate their inputs', () => {
    const rng = new Rng(5);
    const a = genomeOps.random(ctx, rng), b = genomeOps.random(ctx, rng);
    const sa = JSON.stringify(a), sb = JSON.stringify(b);
    for (let i = 0; i < 50; i++) {
      genomeOps.mutate(a, ctx, rng, 1);
      genomeOps.crossover(a, b, ctx, rng);
      for (const op of genomeOps.mutationOperators()) genomeOps.applyOperator(op, a, ctx, rng, 1);
      genomeOps.repair(a, ctx, rng);
    }
    expect(JSON.stringify(a)).toBe(sa);
    expect(JSON.stringify(b)).toBe(sb);
  });
});
