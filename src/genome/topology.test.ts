/** loopCount on the simple body graph; addJoint / rewireJoint never create parallel (redundant) joints. */
import { describe, expect, it } from 'vitest';
import { Rng } from '../core';
import type { Genome, JointGene, MountSpec } from '../core';
import { cloneGenome, createEmptyGenome, genomeOps, loopCount } from './index';
import { openContext } from './testkit';

const beam = (id: string, x: number, y: number) => ({ id, kind: 'beam' as const, x, y, angle: 0, density: 1, friction: 0.5, restitution: 0.1, layer: 0, length: 1, thickness: 0.05 });
const joint = (id: string, kind: 'revolute' | 'weld' | 'distance', a: string, b: string): JointGene => {
  const base = { id, a: { part: a }, b: { part: b }, anchorA: { x: 0.5, y: 0 }, anchorB: { x: -0.5, y: 0 } };
  if (kind === 'revolute') return { ...base, kind, limits: null, motor: null };
  if (kind === 'distance') return { ...base, kind, rope: false } as JointGene;
  return { ...base, kind };
};
const noMounts = new Map<string, MountSpec>();

function chain(n: number): Genome {
  const g = createEmptyGenome();
  for (let i = 0; i < n; i++) g.parts.push(beam(`p${i}`, i, 1));
  for (let i = 0; i + 1 < n; i++) g.joints.push(joint(`j${i}`, 'revolute', `p${i}`, `p${i + 1}`));
  return g;
}

/** Unordered part pairs that are joined by more than one joint. */
function parallelPairs(g: Genome): string[] {
  const seen = new Map<string, number>();
  for (const j of g.joints) {
    if (!('part' in j.a) || !('part' in j.b)) continue;
    const k = [j.a.part, j.b.part].sort().join('|');
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  return [...seen].filter(([, n]) => n > 1).map(([k]) => k);
}

describe('loopCount', () => {
  it('an open chain has no loops; closing it makes exactly one (four-bar)', () => {
    const g = chain(4);
    expect(loopCount(g, noMounts)).toBe(0);
    g.joints.push(joint('jc', 'revolute', 'p3', 'p0'));
    expect(loopCount(g, noMounts)).toBe(1);
  });

  it('parallel joints between the same two parts are not loops', () => {
    const g = chain(2);
    g.joints.push(joint('j-weld', 'weld', 'p0', 'p1'), joint('j-dist', 'distance', 'p1', 'p0'), joint('j-rev2', 'revolute', 'p0', 'p1'));
    expect(loopCount(g, noMounts)).toBe(0);
    const tri = chain(3);
    tri.joints.push(joint('jc', 'revolute', 'p2', 'p0'), joint('jc2', 'weld', 'p0', 'p2'));
    expect(loopCount(tri, noMounts)).toBe(1);
  });

  it('two disconnected triangles have two loops', () => {
    const g = chain(3);
    g.joints.push(joint('jc', 'revolute', 'p2', 'p0'));
    for (const id of ['q0', 'q1', 'q2']) g.parts.push(beam(id, 10, 1));
    g.joints.push(joint('k0', 'revolute', 'q0', 'q1'), joint('k1', 'revolute', 'q1', 'q2'), joint('k2', 'revolute', 'q2', 'q0'));
    expect(loopCount(g, noMounts)).toBe(2);
  });
});

describe('addJoint / rewireJoint do not create redundant parallel joints', () => {
  it('addJoint never joins two parts that are already directly joined', () => {
    const ctx = openContext();
    let applied = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const rng = new Rng(seed);
      const g = genomeOps.random(ctx, rng);
      if (parallelPairs(g).length) continue; // only judge genomes that start clean
      const out = genomeOps.applyOperator('addJoint', g, ctx, rng, 0.5);
      if (!out) continue;
      applied++;
      expect(parallelPairs(out), `seed ${seed}`).toEqual([]);
    }
    expect(applied).toBeGreaterThan(20);
  });

  it('addJoint on a fully joined pair is not applicable', () => {
    const ctx = openContext();
    const g = chain(2);
    for (let seed = 1; seed <= 20; seed++) expect(genomeOps.applyOperator('addJoint', cloneGenome(g), ctx, new Rng(seed), 0.5)).toBeNull();
  });

  it('rewireJoint never reattaches a joint onto a part already joined to its other end', () => {
    const ctx = openContext();
    let applied = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const rng = new Rng(seed);
      const g = genomeOps.random(ctx, rng);
      if (parallelPairs(g).length) continue;
      const out = genomeOps.applyOperator('rewireJoint', g, ctx, rng, 0.5);
      if (!out) continue;
      applied++;
      expect(parallelPairs(out), `seed ${seed}`).toEqual([]);
    }
    expect(applied).toBeGreaterThan(20);
  });
});
