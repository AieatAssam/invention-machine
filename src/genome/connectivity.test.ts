/**
 * Connectivity semantics: every part anchored (directly or transitively) to any known mount — ground or challenge
 * object — belongs to the one framed assembly. Separately mounted sub-assemblies (a friction wheel on each of two shaft
 * hubs) are valid and repair must not weld them together.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { Rng } from '../core';
import type { Genome, GenomeContext, JointGene, MountSpec, PartGene } from '../core';
import { validate } from './validate';
import { repair } from './repair';
import { applyOperator, mutationOperators } from './mutate';
import { createEmptyGenome, mountMap, partComponents } from './util';
import { openContext } from './testkit';

const wheel = (id: string, x: number, y: number, radius: number): PartGene =>
  ({ id, kind: 'wheel', x, y, angle: 0, radius, density: 20, friction: 1.2, restitution: 0, layer: 0 } as PartGene);
const beam = (id: string, x: number, y: number, length: number): PartGene =>
  ({ id, kind: 'beam', x, y, angle: 0, length, thickness: 0.04, density: 20, friction: 0.8, restitution: 0, layer: 0 } as PartGene);
const weld = (id: string, a: string, b: string): JointGene => ({
  id, kind: 'weld', a: a.startsWith('mount:') ? { mount: a.slice(6) } : { part: a }, b: { part: b }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 },
});

/** Two shaft objects (hubs at build (0,0) and (0.5,0)), as in trans-speed-up / trans-reduction, plus a ground mount. */
function shaftContext(): GenomeContext {
  const mounts: MountSpec[] = [
    { id: 'input-hub', on: 'input', position: { x: 0, y: 0 }, allowedJoints: ['weld', 'revolute'], capacity: 2 },
    { id: 'output-hub', on: 'output', position: { x: 0, y: 0 }, allowedJoints: ['weld', 'revolute'], capacity: 2 },
    { id: 'post', on: 'ground', position: { x: 0.25, y: 1.6 }, allowedJoints: ['revolute'], capacity: 2 },
  ];
  const ctx = openContext({ spawn: { x: 0, y: 1, angle: 0 }, envelope: { min: { x: -1, y: 0 }, max: { x: 1.5, y: 2 } } }, mounts);
  ctx.objectPoses = { input: { x: 0, y: 1, angle: 0 }, output: { x: 0.5, y: 1, angle: 0 } };
  return ctx;
}

function frictionPair(): Genome {
  const g = createEmptyGenome('pair');
  g.parts = [wheel('w1', 0, 0, 0.4), wheel('w2', 0.5, 0, 0.105)];
  g.joints = [weld('j1', 'mount:input-hub', 'w1'), weld('j2', 'mount:output-hub', 'w2')];
  return g;
}

const errs = (g: Genome, ctx: GenomeContext) => validate(g, ctx).filter((i) => i.severity === 'error');

describe('connectivity through mounts', () => {
  it('wheels welded to two different shaft hubs form one framed assembly', () => {
    const ctx = shaftContext();
    const g = frictionPair();
    expect(partComponents(g, mountMap(ctx))).toEqual([['w1', 'w2']]);
    expect(errs(g, ctx).map((i) => i.code)).not.toContain('disconnected');
    expect(errs(g, ctx)).toEqual([]);
  });

  it('repair leaves a separately mounted friction pair alone (no joint between the wheels)', () => {
    const ctx = shaftContext();
    for (let s = 1; s <= 25; s++) {
      const r = repair(frictionPair(), ctx, new Rng(s))!;
      expect(r.parts.map((p) => p.id).sort()).toEqual(['w1', 'w2']);
      expect(r.joints.some((j) => 'part' in j.a && 'part' in j.b)).toBe(false);
      expect(r.joints.map((j) => j.id).sort()).toEqual(['j1', 'j2']);
    }
  });

  it('a ground-mounted assembly and an object-mounted assembly count as connected', () => {
    const ctx = shaftContext();
    const g = createEmptyGenome('mixed');
    g.parts = [wheel('w1', 0, 0, 0.1), beam('arm', 0.25, 0.6, 0.3)];
    g.joints = [weld('j1', 'mount:input-hub', 'w1'), { id: 'p', kind: 'revolute', a: { mount: 'post' }, b: { part: 'arm' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 } }];
    expect(partComponents(g, mountMap(ctx))).toHaveLength(1);
  });

  it('a free part that touches no mount is still a disconnected fragment', () => {
    const ctx = shaftContext();
    const g = frictionPair();
    g.parts.push(beam('loose', 0.25, 0.7, 0.2));
    expect(partComponents(g, mountMap(ctx))).toHaveLength(2);
    expect(errs(g, ctx).map((i) => i.code)).toContain('disconnected');
    // repair either joins the loose beam to the framed assembly or drops it; the wheels stay unjoined
    for (let s = 1; s <= 10; s++) {
      const r = repair(g, ctx, new Rng(s))!;
      expect(errs(r, ctx)).toEqual([]);
      expect(r.joints.some((j) => 'part' in j.a && 'part' in j.b && [j.a.part, j.b.part].sort().join() === 'w1,w2')).toBe(false);
    }
  });

  it('joints onto unknown mounts connect nothing', () => {
    const g = createEmptyGenome('u');
    g.parts = [beam('a', 0, 0, 0.2), beam('b', 0.5, 0, 0.2)];
    g.joints = [weld('ja', 'mount:ghost', 'a'), weld('jb', 'mount:ghost', 'b')];
    expect(partComponents(g, new Map())).toHaveLength(2);
  });

  it('mutation keeps separately mounted wheels un-jointed unless an operator adds that joint on purpose (property)', async () => {
    const ctx = shaftContext();
    const ops = mutationOperators().filter((o) => o !== 'addJoint' && o !== 'rewireJoint' && o !== 'addModule');
    await fc.assert(fc.property(fc.integer({ min: 1, max: 1e6 }), fc.constantFrom(...ops), (seed, op) => {
      const out = applyOperator(op, frictionPair(), ctx, new Rng(seed), 0.3);
      if (!out) return; // operator not applicable
      expect(errs(out, ctx)).toEqual([]);
      const pm = new Set(out.parts.map((p) => p.id));
      const jm = new Set(out.joints.map((j) => j.id));
      // only while both wheels are still mounted (detachMount may free one; rejoining a free wheel is correct)
      if (pm.has('w1') && pm.has('w2') && jm.has('j1') && jm.has('j2')) {
        expect(out.joints.some((j) => 'part' in j.a && 'part' in j.b && [j.a.part, j.b.part].sort().join() === 'w1,w2')).toBe(false);
      }
    }), { numRuns: 120 });
  });
});
