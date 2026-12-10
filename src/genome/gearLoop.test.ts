import { describe, expect, it } from 'vitest';
import { Rng, type Genome, type GenomeContext, type JointGene, type PartGene } from '../core';
import { gearLoopConflicts } from './validate';
import { dropInconsistentGearLoops, repair } from './repair';
import { validate } from './validate';

const gear = (id: string, x: number, y: number, layer: number): PartGene =>
  ({ id, kind: 'gear', x, y, angle: 0, radius: 0.4, teeth: 20, density: 100, friction: 0.8, restitution: 0, layer } as PartGene);
const pin = (id: string, b: string, x: number, y: number): JointGene =>
  ({ id, kind: 'revolute', a: { part: 'base' }, b: { part: b }, anchorA: { x, y }, anchorB: { x: 0, y: 0 } } as JointGene);

function train(r1: number, r2: number, r3: number): Genome {
  return {
    formatVersion: 1, id: 't',
    parts: [{ id: 'base', kind: 'plate', x: 0, y: 0, angle: 0, width: 3, height: 2.2, density: 200, friction: 0.8, restitution: 0, layer: 0 } as PartGene,
      gear('g1', -0.6, 0, 1), gear('g2', 0.6, 0, 2), gear('g3', 0, 0.8, 3)],
    joints: [pin('j1', 'g1', -0.6, 0), pin('j2', 'g2', 0.6, 0), pin('j3', 'g3', 0, 0.8)],
    gears: [{ id: 'm1', jointA: 'j1', jointB: 'j2', ratio: r1 }, { id: 'm2', jointA: 'j2', jointB: 'j3', ratio: r2 }, { id: 'm3', jointA: 'j3', jointB: 'j1', ratio: r3 }],
    sensors: [], controllers: [], lineage: { parents: [], generation: 0, operator: 'manual' },
  };
}
const ctx: GenomeContext = {
  build: {
    spawn: { x: 0, y: 0, angle: 0 }, envelope: { min: { x: -4, y: -4 }, max: { x: 4, y: 4 } },
    allowedParts: ['plate', 'gear'], allowedJoints: ['revolute'], allowedControllers: ['constant'],
    allowMotors: true, allowSensors: false, allowGears: true,
    limits: { maxParts: 12, maxJoints: 20, maxMass: 5000, maxMotors: 2, maxMotorTorque: 100, maxMotorSpeed: 10 },
  },
  mounts: [],
};

describe('gear loop consistency (D13)', () => {
  it('product of ratios around the cycle must be 1', () => {
    expect(gearLoopConflicts(train(2, 3, 1 / 6).gears)).toEqual([]);
    expect(gearLoopConflicts(train(-2, -0.5, 1).gears)).toEqual([]);
    expect(gearLoopConflicts(train(-1, -2, -0.5).gears)).toHaveLength(1); // product −1: sign mismatch
    const bad = gearLoopConflicts(train(-1, -2, -2).gears);
    expect(bad).toHaveLength(1);
    expect(bad[0].index).toBe(2);
    expect(bad[0].product).toBeCloseTo(-4, 9);
    // orientation does not matter: reversing a coupling inverts its ratio
    const g = train(2, 3, 6);
    g.gears[2] = { id: 'm3', jointA: 'j1', jointB: 'j3', ratio: 6 };
    expect(gearLoopConflicts(g.gears)).toEqual([]);
  });
  it('validate() warns, repair() drops the most extreme coupling of the bad cycle', () => {
    const g = train(-1, -2, -2);
    const w = validate(g, ctx).filter((i) => i.code === 'gear-loop');
    expect(w).toHaveLength(1);
    expect(w[0].severity).toBe('warning');
    const r = repair(g, ctx, new Rng(1))!;
    expect(r).not.toBeNull();
    expect(validate(r, ctx).filter((i) => i.code === 'gear-loop')).toEqual([]);
    expect(r.gears.map((c) => c.id).sort()).toEqual(['m1', 'm2']); // m3 ties m2 on |log ratio| and closes the cycle
    const h = train(1.5, 12, 1);
    dropInconsistentGearLoops(h);
    expect(h.gears.map((c) => c.id)).toEqual(['m1', 'm3']);
  });
});
