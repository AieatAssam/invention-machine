/** Directed mass-reducing operators: slimPart, lightenPart, removeRedundantPart. */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { Rng } from '../core';
import type { Genome, GenomeContext, JointGene, MountSpec, PartGene } from '../core';
import { validate } from './validate';
import { randomGenome } from './random';
import { applyOperator, mutationOperators, PARAMETER_OPERATORS, TOPOLOGY_OPERATORS } from './mutate';
import { genomeMass } from './geometry';
import { mountComponents } from './mountOps';
import { toWorld } from './math';
import { createEmptyGenome, isPartRef } from './util';
import { openContext, randomContext } from './testkit';

const MASS_OPS = ['slimPart', 'lightenPart', 'removeRedundantPart'] as const;
const errs = (g: Genome, ctx: GenomeContext) => validate(g, ctx).filter((i) => i.severity === 'error');

const beam = (id: string, x: number, y: number, length: number, angle = 0, thickness = 0.08): PartGene =>
  ({ id, kind: 'beam', x, y, angle, length, thickness, density: 60, friction: 0.8, restitution: 0, layer: 0 } as PartGene);
const pin = (id: string, a: string, b: string, anchorA: { x: number; y: number }, anchorB: { x: number; y: number }): JointGene => ({
  id, kind: 'revolute',
  a: a.startsWith('mount:') ? { mount: a.slice(6) } : { part: a }, b: b.startsWith('mount:') ? { mount: b.slice(6) } : { part: b }, anchorA, anchorB,
});

/** Two ground anchors 2 m apart (build frame (−1,0) and (1,0)), allowing pins only. */
function anchorContext(): GenomeContext {
  const mounts: MountSpec[] = [
    { id: 'L', on: 'ground', position: { x: -1, y: 1 }, allowedJoints: ['revolute', 'distance'], capacity: 3 },
    { id: 'R', on: 'ground', position: { x: 1, y: 1 }, allowedJoints: ['revolute', 'distance'], capacity: 3 },
  ];
  return openContext({ allowedJoints: ['revolute', 'distance'], allowedParts: ['beam', 'plate'] }, mounts);
}

/**
 * A deck beam pinned to both anchors, a king post hanging from its middle and two struts from the anchors to the
 * post foot (a triangulated king-post truss), plus a dangling beam and a duplicate (parallel) deck beam: the
 * dangling beam and either deck beam are removable without separating the anchors.
 */
function kingPost(): Genome {
  const g = createEmptyGenome('kp');
  const s = Math.hypot(1, 0.5), a = Math.atan2(-0.5, 1);
  g.parts = [
    beam('deck', 0, 0, 2.1),
    { ...beam('deck2', 0, 0, 2.1, 0, 0.05), layer: 1 } as PartGene,
    beam('post', 0, -0.25, 0.5, Math.PI / 2),
    beam('sL', -0.5, -0.25, s, a),
    beam('sR', 0.5, -0.25, s, -a),
    beam('tail', -0.2, 0.2, 0.4, Math.PI / 2, 0.05),
  ];
  g.joints = [
    pin('d1', 'mount:L', 'deck', { x: 0, y: 0 }, { x: -1, y: 0 }),
    pin('d2', 'mount:R', 'deck', { x: 0, y: 0 }, { x: 1, y: 0 }),
    pin('e1', 'mount:L', 'deck2', { x: 0, y: 0 }, { x: -1, y: 0 }),
    pin('e2', 'mount:R', 'deck2', { x: 0, y: 0 }, { x: 1, y: 0 }),
    pin('p1', 'deck', 'post', { x: 0, y: 0 }, { x: 0.25, y: 0 }),
    pin('s1', 'mount:L', 'sL', { x: 0, y: 0 }, { x: -s / 2, y: 0 }),
    pin('s2', 'mount:R', 'sR', { x: 0, y: 0 }, { x: s / 2, y: 0 }),
    pin('f1', 'sL', 'post', { x: s / 2, y: 0 }, { x: -0.25, y: 0 }),
    pin('f2', 'sR', 'post', { x: -s / 2, y: 0 }, { x: -0.25, y: 0 }),
    pin('t1', 'deck', 'tail', { x: -0.2, y: 0 }, { x: -0.2, y: 0 }),
  ];
  return g;
}

describe('mass-reducing operators', () => {
  it('are registered (and therefore arms of adaptive operator selection)', () => {
    for (const op of MASS_OPS) expect(mutationOperators()).toContain(op);
    expect(Object.keys(PARAMETER_OPERATORS)).toEqual(expect.arrayContaining(['slimPart', 'lightenPart']));
    expect(Object.keys(TOPOLOGY_OPERATORS)).toContain('removeRedundantPart');
  });

  it('never increase mass and always return valid genomes (property, random contexts)', async () => {
    await fc.assert(fc.property(fc.integer({ min: 1, max: 1e6 }), fc.constantFrom(...MASS_OPS), (seed, op) => {
      const ctx = randomContext(seed);
      const g = randomGenome(ctx, new Rng(seed));
      const out = applyOperator(op, g, ctx, new Rng(seed + 1), 0.5);
      if (!out) return;
      expect(errs(out, ctx)).toEqual([]);
      expect(genomeMass(out)).toBeLessThanOrEqual(genomeMass(g) + 1e-9);
    }), { numRuns: 200 });
  });

  it('the hand-built truss fixture is valid', () => {
    expect(errs(kingPost(), anchorContext())).toEqual([]);
  });

  it('removeRedundantPart keeps the anchors connected and drops only removable members', () => {
    const ctx = anchorContext();
    const g = kingPost();
    const seen = new Set<string>();
    for (let s = 1; s <= 60; s++) {
      const out = applyOperator('removeRedundantPart', g, ctx, new Rng(s), 0.5);
      expect(out).not.toBeNull();
      expect(errs(out!, ctx)).toEqual([]);
      expect(out!.parts.length).toBe(g.parts.length - 1);
      const gone = g.parts.find((p) => !out!.parts.some((q) => q.id === p.id))!.id;
      seen.add(gone);
      // both anchors are still reached by one assembly
      expect(mountComponents(out!, ctx).some((c) => c.sites.has('ground:L') && c.sites.has('ground:R'))).toBe(true);
      expect(genomeMass(out!)).toBeLessThan(genomeMass(g));
    }
    // the post and the struts each hold part of the truss to an anchor only through the deck... removing the post
    // leaves the struts dangling but connected (to the anchors), so it is allowed; nothing ever splits the anchors
    expect(seen.has('tail')).toBe(true);
    expect(seen.has('deck') || seen.has('deck2')).toBe(true);
  });

  it('removeRedundantPart refuses to cut the only member joining two anchors', () => {
    const ctx = anchorContext();
    const g = createEmptyGenome('one');
    g.parts = [beam('deck', 0, 0, 2.1)];
    g.joints = [pin('d1', 'mount:L', 'deck', { x: 0, y: 0 }, { x: -1, y: 0 }), pin('d2', 'mount:R', 'deck', { x: 0, y: 0 }, { x: 1, y: 0 })];
    for (let s = 1; s <= 10; s++) expect(applyOperator('removeRedundantPart', g, ctx, new Rng(s), 0.5)).toBeNull();
  });

  it('slimPart trims an overhang without moving any joint anchor in the world', () => {
    const ctx = anchorContext();
    const g = createEmptyGenome('trim');
    // a 3 m beam pinned at x = −1 and x = 1 (build frame): 0.5 m overhang at each end
    g.parts = [beam('deck', 0, 0, 3)];
    g.joints = [pin('d1', 'mount:L', 'deck', { x: 0, y: 0 }, { x: -1, y: 0 }), pin('d2', 'mount:R', 'deck', { x: 0, y: 0 }, { x: 1, y: 0 })];
    let trimmed = 0;
    for (let s = 1; s <= 40; s++) {
      const out = applyOperator('slimPart', g, ctx, new Rng(s), 0.6);
      if (!out) continue;
      expect(errs(out, ctx)).toEqual([]);
      const p = out.parts[0] as Extract<PartGene, { kind: 'beam' }>;
      for (const j of out.joints) {
        const w = toWorld(p, isPartRef(j.b) ? j.anchorB : j.anchorA);
        expect(Math.abs(w.y)).toBeLessThan(1e-9);
        expect([-1, 1].some((x) => Math.abs(w.x - x) < 1e-9)).toBe(true);
      }
      if (p.length < 3 - 1e-6) { trimmed++; expect(p.length).toBeGreaterThanOrEqual(2); }
      else expect(p.thickness).toBeLessThan(0.08);
    }
    expect(trimmed).toBeGreaterThan(0);
  });

  it('lightenPart lowers one density and respects the global minimum', () => {
    const ctx = anchorContext();
    const g = kingPost();
    for (const p of g.parts) p.density = 20.5;
    for (let s = 1; s <= 20; s++) {
      const out = applyOperator('lightenPart', g, ctx, new Rng(s), 1);
      expect(out).not.toBeNull();
      for (const p of out!.parts) expect(p.density).toBeGreaterThanOrEqual(20);
    }
    for (const p of g.parts) p.density = 20;
    expect(applyOperator('lightenPart', g, ctx, new Rng(1), 1)).toBeNull();
  });
});
