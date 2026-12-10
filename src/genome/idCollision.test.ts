/**
 * Regression: ids are one namespace across parts, joints, gears, sensors and
 * controllers. A joint whose id equals a part id must be reported by
 * `validate` and renamed (deterministically) by `repair`.
 */
import { describe, expect, it } from 'vitest';
import { Rng } from '../core';
import type { Genome, JointGene } from '../core';
import { cloneGenome, genomeOps, hasErrors } from './index';
import { openContext } from './testkit';

const ctx = openContext();

/** First seeded random genome with ≥1 joint that validates cleanly. */
function validGenomeWithJoints(): Genome {
  for (let s = 1; s < 500; s++) {
    const g = genomeOps.random(ctx, new Rng(s));
    if (g.joints.length > 0 && g.parts.length > 0 && !hasErrors(genomeOps.validate(g, ctx))) return g;
  }
  throw new Error('no valid random genome with joints found');
}

/** Rename joints[0] to parts[0].id, rewriting every reference to the old joint id. */
function collide(src: Genome): { g: Genome; partId: string; oldJointId: string } {
  const g = cloneGenome(src);
  const partId = g.parts[0].id;
  const oldJointId = g.joints[0].id;
  g.joints[0].id = partId;
  for (const s of g.sensors) if (s.kind === 'jointAngle' && s.joint === oldJointId) s.joint = partId;
  for (const c of g.gears) {
    if (c.jointA === oldJointId) c.jointA = partId;
    if (c.jointB === oldJointId) c.jointB = partId;
  }
  return { g, partId, oldJointId };
}

describe('joint id colliding with a part id', () => {
  it('validate reports the collision as an error on the joint', () => {
    const { g, partId } = collide(validGenomeWithJoints());
    const errs = genomeOps.validate(g, ctx).filter((i) => i.severity === 'error');
    expect(errs).toContainEqual(expect.objectContaining({ code: 'duplicate-id', path: 'joints[0].id' }));
    expect(errs.find((i) => i.code === 'duplicate-id')?.message).toContain(partId);
  });

  it('repair renames the joint to a fresh unique id, deterministically, and the result validates', () => {
    const base = validGenomeWithJoints();
    const { g, partId } = collide(base);
    const r1 = genomeOps.repair(g, ctx, new Rng(7));
    const r2 = genomeOps.repair(cloneGenome(g), ctx, new Rng(7));
    expect(r1).not.toBeNull();
    expect(r1).toEqual(r2); // deterministic for the same seed
    const r = r1!;
    expect(hasErrors(genomeOps.validate(r, ctx))).toBe(false);
    // the part keeps its id; the joint is renamed, nothing is dropped
    expect(r.parts.map((p) => p.id)).toContain(partId);
    expect(r.joints.some((j) => j.id === partId)).toBe(false);
    expect(r.joints.length).toBe(base.joints.length);
    const all = [...r.parts, ...r.joints, ...r.gears, ...r.sensors, ...r.controllers].map((x) => x.id);
    expect(new Set(all).size).toBe(all.length);
  });

  it('repair re-points references (motor sensor, gear) to the renamed joint', () => {
    // Hand-built so every reference is live (repair prunes orphan sensors/controllers/gears).
    const base = { angle: 0, density: 100, friction: 0.8, restitution: 0 };
    const motor = { mode: 'velocity' as const, maxTorque: 10, maxSpeed: 5, controller: 'c' };
    const clean: Genome = {
      formatVersion: 1, id: 'g',
      parts: [
        { ...base, id: 'body', kind: 'plate', x: 0, y: 1, width: 1.2, height: 0.2, layer: 0 },
        { ...base, id: 'wl', kind: 'wheel', x: -0.5, y: 1, radius: 0.2, layer: 1 },
        { ...base, id: 'wr', kind: 'wheel', x: 0.5, y: 1, radius: 0.2, layer: 1 },
      ] as Genome['parts'],
      joints: [
        { id: 'jl', kind: 'revolute', a: { part: 'body' }, b: { part: 'wl' }, anchorA: { x: -0.5, y: 0 }, anchorB: { x: 0, y: 0 }, motor },
        { id: 'jr', kind: 'revolute', a: { part: 'body' }, b: { part: 'wr' }, anchorA: { x: 0.5, y: 0 }, anchorB: { x: 0, y: 0 } },
      ],
      gears: [{ id: 'gc', jointA: 'jl', jointB: 'jr', ratio: -1 }],
      sensors: [{ id: 'sx', kind: 'jointAngle', joint: 'jl' }],
      controllers: [{ id: 'c', kind: 'threshold', sensor: 'sx', threshold: 0, hysteresis: 0.1, low: -1, high: 1 }],
      lineage: { parents: [], generation: 0, operator: 'manual' },
    };
    expect(genomeOps.validate(clean, ctx).filter((i) => i.severity === 'error')).toEqual([]);

    // Collide: joint 'jl' -> 'wl' (a part id), with every reference following it.
    const g = cloneGenome(clean);
    g.joints[0].id = 'wl';
    g.gears[0].jointA = 'wl';
    (g.sensors[0] as { joint: string }).joint = 'wl';
    expect(genomeOps.validate(g, ctx)).toContainEqual(expect.objectContaining({ severity: 'error', code: 'duplicate-id', path: 'joints[0].id' }));

    const r = genomeOps.repair(g, ctx, new Rng(5))!;
    expect(r).not.toBeNull();
    expect(r).toEqual(genomeOps.repair(cloneGenome(g), ctx, new Rng(5)));
    expect(genomeOps.validate(r, ctx).filter((i) => i.severity === 'error')).toEqual([]);
    expect(r.parts.map((p) => p.id).sort()).toEqual(['body', 'wl', 'wr']);
    const motorJoint = r.joints.find((j: JointGene) => j.kind === 'revolute' && j.motor);
    expect(motorJoint).toBeDefined();
    const newId = motorJoint!.id;
    expect(newId).not.toBe('wl');
    expect(r.joints.map((j) => j.id).sort()).toEqual([newId, 'jr'].sort());
    expect(motorJoint!.b).toEqual({ part: 'wl' }); // the joint still connects the same parts
    expect(r.sensors).toEqual([{ id: 'sx', kind: 'jointAngle', joint: newId }]);
    expect(r.gears).toHaveLength(1);
    expect(r.gears[0]).toMatchObject({ jointA: newId, jointB: 'jr' });
  });
});
