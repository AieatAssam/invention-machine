import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Rng } from '../core';
import type { Genome, GenomeContext } from '../core';
import { cloneGenome, genomeOps, motorCount, mountBuildPos } from './index';
import { openContext, randomContext } from './testkit';

const errors = (g: Genome, ctx: GenomeContext) => genomeOps.validate(g, ctx).filter((i) => i.severity === 'error');
const seedArb = fc.integer({ min: 0, max: 0x7fffffff });

function expectValid(g: Genome, ctx: GenomeContext): void {
  const e = errors(g, ctx);
  if (e.length) throw new Error(`invalid genome: ${JSON.stringify(e.slice(0, 5))}`);
}

/** Corrupt a genome while keeping its TypeScript shape: NaN/inf/negative numbers, dangling refs, duplicate ids, bad kinds. */
function corrupt(g: Genome, rng: Rng): Genome {
  const c = cloneGenome(g) as unknown as Record<string, unknown[]> & Genome;
  const bad = () => rng.pick([NaN, Infinity, -Infinity, -1, 0, 1e9, -1e9, 1e-12]);
  const n = rng.int(1, 12);
  for (let i = 0; i < n; i++) {
    const r = rng.int(0, 11);
    const p = c.parts.length ? (rng.pick(c.parts) as unknown as Record<string, unknown>) : null;
    const j = c.joints.length ? (rng.pick(c.joints) as unknown as Record<string, unknown>) : null;
    if (r === 0 && p) { const k = rng.pick(Object.keys(p).filter((x) => typeof p[x] === 'number')); p[k] = bad(); }
    if (r === 1 && j) { j.anchorA = { x: bad(), y: bad() }; }
    if (r === 2 && j) { j.b = { part: 'ghost' }; }
    if (r === 3 && c.parts.length > 1) { (c.parts[1] as { id: string }).id = c.parts[0].id; }
    if (r === 4 && p) { p.kind = 'banana'; }
    if (r === 5 && j) { j.kind = rng.pick(['revolute', 'weld', 'spring', 'distance', 'prismatic', 'nope']); }
    if (r === 6 && p) { p.vertices = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }]; p.kind = 'polygon'; }
    if (r === 7) { c.gears.push({ id: 'gx', jointA: c.joints[0]?.id ?? 'q', jointB: 'zz', ratio: NaN }); }
    if (r === 8 && j) { j.a = { mount: 'no-such-mount' }; }
    if (r === 9) { c.controllers.push({ id: 'cx', kind: 'neuron', inputs: [{ sensor: 'none', weight: NaN }], bias: Infinity }); }
    if (r === 10 && p) { p.x = 1e6; p.y = -1e6; }
    if (r === 11 && j) { j.motor = { mode: 'position', maxTorque: -5, maxSpeed: NaN, controller: 'ghost' }; }
  }
  return c;
}

describe('random', () => {
  it('produces valid genomes for random contexts', async () => {
    await fc.assert(fc.property(seedArb, seedArb, (cs, gs) => {
      const ctx = randomContext(cs);
      const g = genomeOps.random(ctx, new Rng(gs));
      expectValid(g, ctx);
      expect(g.lineage.operator).toBe('random');
      expect(g.lineage.parents).toEqual([]);
      expect(g.lineage.generation).toBe(0);
    }), { numRuns: 300 });
  });

  it('makes varied small machines (2–8 parts), usually actuated, sometimes on mounts', () => {
    const ctx = openContext({}, [{ id: 'm0', on: 'ground', position: { x: 0, y: 2 } }]);
    const counts = new Set<number>(), kinds = new Set<string>();
    let motorised = 0, mounted = 0;
    const N = 150;
    for (let s = 0; s < N; s++) {
      const g = genomeOps.random(ctx, new Rng(s));
      expect(g.parts.length).toBeGreaterThanOrEqual(2);
      expect(g.parts.length).toBeLessThanOrEqual(8);
      counts.add(g.parts.length);
      g.parts.forEach((p) => kinds.add(p.kind));
      if (motorCount(g) > 0) motorised++;
      if (g.joints.some((j) => 'mount' in j.a || 'mount' in j.b)) mounted++;
    }
    expect(counts.size).toBeGreaterThanOrEqual(5);
    expect(kinds.size).toBe(7);
    expect(motorised / N).toBeGreaterThan(0.7);
    expect(mounted).toBeGreaterThan(10);
    expect(mountBuildPos(ctx, ctx.mounts[0])).toEqual({ x: 0, y: 1 });
  });

  it('is deterministic for a seed', () => {
    const ctx = randomContext(42);
    expect(JSON.stringify(genomeOps.random(ctx, new Rng(7)))).toBe(JSON.stringify(genomeOps.random(ctx, new Rng(7))));
  });
});

describe('repair', () => {
  it('turns corrupted (structurally typed) genomes into valid ones or null', async () => {
    await fc.assert(fc.property(seedArb, seedArb, (cs, gs) => {
      const ctx = randomContext(cs);
      const rng = new Rng(gs);
      const src = genomeOps.random(openContext(), rng);
      const bad = corrupt(src, rng);
      const snapshot = JSON.stringify(bad);
      const r = genomeOps.repair(bad, ctx, rng);
      expect(JSON.stringify(bad)).toBe(snapshot);
      if (r) expectValid(r, ctx);
    }), { numRuns: 300 });
  });

  it('never throws on arbitrary values', async () => {
    await fc.assert(fc.property(fc.anything(), seedArb, (x, s) => {
      const ctx = randomContext(s);
      const r = genomeOps.repair(x as Genome, ctx, new Rng(s));
      if (r) expectValid(r, ctx);
    }), { numRuns: 300 });
  });

  it('leaves valid genomes valid and keeps id & lineage', () => {
    const ctx = randomContext(5);
    const g = genomeOps.random(ctx, new Rng(1));
    const r = genomeOps.repair(g, ctx, new Rng(2))!;
    expectValid(r, ctx);
    expect(r.id).toBe(g.id);
    expect(r.lineage).toEqual(g.lineage);
    expect(r.parts.length).toBe(g.parts.length);
  });

  it('fits budgets, envelope and strips disallowed components', () => {
    const big = openContext();
    const tight = openContext({
      envelope: { min: { x: -0.5, y: 0.5 }, max: { x: 0.5, y: 1.5 } },
      allowedParts: ['beam'], allowedJoints: ['weld'], allowMotors: false, allowSensors: false, allowGears: false,
      limits: { maxParts: 3, maxJoints: 2, maxMass: 2, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxMaterialArea: 0.05 },
    });
    for (let s = 0; s < 40; s++) {
      const g = genomeOps.random(big, new Rng(s));
      const r = genomeOps.repair(g, tight, new Rng(s));
      expect(r).not.toBeNull();
      expectValid(r!, tight);
      expect(r!.parts.every((p) => p.kind === 'beam')).toBe(true);
      expect(r!.joints.every((j) => j.kind === 'weld')).toBe(true);
      expect(r!.sensors.length + r!.gears.length + motorCount(r!)).toBe(0);
    }
  });
});

describe('mutation', () => {
  it('mutate^n stays valid with correct lineage', async () => {
    await fc.assert(fc.property(seedArb, seedArb, (cs, gs) => {
      const ctx = cs % 3 === 0 ? openContext() : randomContext(cs);
      const rng = new Rng(gs);
      let g = genomeOps.random(ctx, rng);
      for (let k = 0; k < 12; k++) {
        const before = JSON.stringify(g);
        const m = genomeOps.mutate(g, ctx, rng, rng.range(0.05, 1));
        expect(JSON.stringify(g)).toBe(before);
        expectValid(m, ctx);
        expect(m.id).not.toBe(g.id);
        expect(m.lineage.parents).toEqual([g.id]);
        expect(m.lineage.generation).toBe(g.lineage.generation + 1);
        expect(m.lineage.operator.startsWith('mutate:')).toBe(true);
        g = m;
      }
    }), { numRuns: 120 });
  });

  it('every named operator returns null or a valid new genome and never mutates its input', async () => {
    const names = genomeOps.mutationOperators();
    expect(names.length).toBeGreaterThanOrEqual(23);
    await fc.assert(fc.property(seedArb, seedArb, (cs, gs) => {
      const ctx = cs % 2 ? openContext() : randomContext(cs);
      const rng = new Rng(gs);
      const g = genomeOps.random(ctx, rng);
      for (const name of names) {
        const before = JSON.stringify(g);
        const r = genomeOps.applyOperator(name, g, ctx, rng, rng.range(0.1, 1));
        expect(JSON.stringify(g)).toBe(before);
        if (r) {
          expectValid(r, ctx);
          expect(r.lineage.operator).toBe(`mutate:${name}`);
          expect(r.lineage.parents).toEqual([g.id]);
        }
      }
      expect(genomeOps.applyOperator('noSuchOperator', g, ctx, rng, 0.5)).toBeNull();
      expect(genomeOps.applyOperator('__proto__', g, ctx, rng, 0.5)).toBeNull();
    }), { numRuns: 60 });
  });

  it('each operator is applicable somewhere in an open context', () => {
    // two mounts so that the mount operators (attachToMount, bridgeMounts, detachMount, swapMount) have something to act on
    const ctx = openContext({}, [{ id: 'mA', on: 'ground', position: { x: -1.5, y: 1 } }, { id: 'mB', on: 'ground', position: { x: 1.2, y: 1.6 } }]);
    const hits = new Map<string, number>();
    for (let s = 0; s < 40; s++) {
      const rng = new Rng(s);
      let g = genomeOps.random(ctx, rng);
      g = genomeOps.applyOperator('addSensorController', g, ctx, rng, 0.5) ?? g;
      g = genomeOps.applyOperator('addModule', g, ctx, rng, 0.5) ?? g;
      for (const name of genomeOps.mutationOperators()) if (genomeOps.applyOperator(name, g, ctx, rng, 0.7)) hits.set(name, (hits.get(name) ?? 0) + 1);
    }
    for (const name of genomeOps.mutationOperators()) expect(hits.get(name) ?? 0, name).toBeGreaterThan(0);
  });

  it('is deterministic for a seed', () => {
    const ctx = openContext();
    const g = genomeOps.random(ctx, new Rng(9));
    const run = () => { const rng = new Rng(77); let x = g; for (let i = 0; i < 8; i++) x = genomeOps.mutate(x, ctx, rng, 0.8); return JSON.stringify(x); };
    expect(run()).toBe(run());
  });

  it('topology broadens over repeated mutation', () => {
    const ctx = openContext();
    const startCounts = new Set<number>(), endCounts = new Set<number>();
    const startKinds = new Set<string>(), endKinds = new Set<string>();
    let maxStart = 0, maxEnd = 0, loops = 0;
    for (let s = 0; s < 12; s++) {
      const rng = new Rng(1000 + s);
      let g = genomeOps.random(ctx, rng);
      startCounts.add(g.parts.length); maxStart = Math.max(maxStart, g.parts.length);
      g.joints.forEach((j) => startKinds.add(j.kind));
      for (let k = 0; k < 40; k++) {
        g = genomeOps.mutate(g, ctx, rng, 0.9);
        endCounts.add(g.parts.length); maxEnd = Math.max(maxEnd, g.parts.length);
        g.joints.forEach((j) => endKinds.add(j.kind));
        if (g.joints.length >= g.parts.length) loops++;
      }
    }
    expect(endCounts.size).toBeGreaterThan(startCounts.size);
    expect(maxEnd).toBeGreaterThan(maxStart);
    expect(endKinds.size).toBeGreaterThanOrEqual(startKinds.size);
    expect(endKinds.size).toBe(5);
    expect(loops).toBeGreaterThan(0); // closed kinematic loops appear
  });
});

describe('crossover', () => {
  it('produces valid children of both parents without touching them', async () => {
    await fc.assert(fc.property(seedArb, seedArb, (cs, gs) => {
      const ctx = cs % 2 ? openContext() : randomContext(cs);
      const rng = new Rng(gs);
      const a = genomeOps.random(ctx, rng);
      const b = rng.bool() ? genomeOps.random(ctx, rng) : genomeOps.mutate(a, ctx, rng, 0.3);
      const sa = JSON.stringify(a), sb = JSON.stringify(b);
      const c = genomeOps.crossover(a, b, ctx, rng);
      expect(JSON.stringify(a)).toBe(sa); expect(JSON.stringify(b)).toBe(sb);
      expectValid(c, ctx);
      expect(c.lineage.parents).toEqual([a.id, b.id]);
      expect(c.lineage.generation).toBe(Math.max(a.lineage.generation, b.lineage.generation) + 1);
      expect(c.lineage.operator.startsWith('crossover:')).toBe(true);
    }), { numRuns: 200 });
  });

  it('uses parameter blend for matching topology and graft otherwise', () => {
    const ctx = openContext();
    const ops = new Set<string>();
    for (let s = 0; s < 30; s++) {
      const rng = new Rng(s);
      const a = genomeOps.random(ctx, rng);
      const b = genomeOps.applyOperator('perturbDimensions', a, ctx, rng, 0.5) ?? a;
      ops.add(genomeOps.crossover(a, b, ctx, rng).lineage.operator);
      ops.add(genomeOps.crossover(a, genomeOps.random(ctx, rng), ctx, rng).lineage.operator);
    }
    expect(ops.has('crossover:blend')).toBe(true);
    expect(ops.has('crossover:graft')).toBe(true);
  });

  it('is deterministic for a seed', () => {
    const ctx = openContext();
    const a = genomeOps.random(ctx, new Rng(1)), b = genomeOps.random(ctx, new Rng(2));
    expect(JSON.stringify(genomeOps.crossover(a, b, ctx, new Rng(5)))).toBe(JSON.stringify(genomeOps.crossover(a, b, ctx, new Rng(5))));
  });
});

describe('distance', () => {
  it('satisfies identity, symmetry and non-negativity, and stays within ~[0, 2]', async () => {
    await fc.assert(fc.property(seedArb, seedArb, (s1, s2) => {
      const ctx = openContext();
      const a = genomeOps.random(ctx, new Rng(s1));
      const b = genomeOps.random(ctx, new Rng(s2));
      expect(genomeOps.distance(a, a)).toBe(0);
      expect(genomeOps.distance(a, { ...cloneGenome(a), id: 'other', lineage: { parents: ['x'], generation: 9, operator: 'manual' } })).toBe(0);
      const d = genomeOps.distance(a, b);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(2.01);
      expect(Math.abs(d - genomeOps.distance(b, a))).toBeLessThan(1e-9);
    }), { numRuns: 200 });
  });

  it('ranks small mutations closer than unrelated genomes', () => {
    const ctx = openContext();
    let near = 0, far = 0;
    for (let s = 0; s < 40; s++) {
      const rng = new Rng(s);
      const a = genomeOps.random(ctx, rng);
      const m = genomeOps.applyOperator('perturbDimensions', a, ctx, rng, 0.2) ?? a;
      near += genomeOps.distance(a, m);
      far += genomeOps.distance(a, genomeOps.random(ctx, rng));
    }
    expect(near / 40).toBeLessThan(0.3);
    expect(far / 40).toBeGreaterThan(0.6);
    expect(near).toBeLessThan(far);
  });
});
