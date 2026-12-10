/**
 * Hand-built reference solutions: proof that robotics challenges which
 * evolution does not (reliably) solve in an interactive budget are solvable
 * with ordinary mechanisms under the real physics.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Genome, PartGene, JointGene, MotorGene } from '../../../core';
import { evaluateGenome } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { roboObstacleCourse } from './obstacleCourse';
import { roboShapeShifter } from './shapeShifter';

const part = (p: Omit<PartGene, 'friction' | 'restitution' | 'density' | 'layer'> & Partial<PartGene>): PartGene =>
  ({ friction: 0.9, restitution: 0.05, density: 60, layer: 0, ...p } as PartGene);
const motor = (controller: string, maxTorque: number, maxSpeed: number, mode: MotorGene['mode'] = 'velocity'): MotorGene =>
  ({ mode, maxTorque, maxSpeed, controller });

/**
 * Low cart (1.7 m chassis, 0.2 m wheels) carrying a 1.6 m mast folded flat on a motorised hinge. A sequence
 * controller drives for 8 s (through the 50 cm passage), then stops and swings the mast up to vertical (top ≈ 1.83 m).
 */
const SHAPE_SHIFTER: Genome = {
  formatVersion: 1, id: 'ref-folding-mast', gears: [], sensors: [],
  parts: [
    part({ id: 'ch', kind: 'plate', x: 0, y: 0, angle: 0, width: 1.7, height: 0.06 }),
    part({ id: 'w0', kind: 'wheel', x: -0.6, y: 0, angle: 0, radius: 0.2, layer: 1 }),
    part({ id: 'w1', kind: 'wheel', x: 0.6, y: 0, angle: 0, radius: 0.2, layer: 1 }),
    part({ id: 'mast', kind: 'beam', x: 0, y: 0.055, angle: 0, length: 1.6, thickness: 0.05, density: 20, layer: 2 }),
  ],
  joints: [
    { id: 'a0', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w0' }, anchorA: { x: -0.6, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor('drive', 60, 8) },
    { id: 'a1', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w1' }, anchorA: { x: 0.6, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor('drive', 60, 8) },
    { id: 'hinge', kind: 'revolute', a: { part: 'ch' }, b: { part: 'mast' }, anchorA: { x: -0.8, y: 0.03 }, anchorB: { x: -0.8, y: -0.025 }, limits: [0, 1.57], motor: motor('raise', 80, 1, 'position') },
  ] as JointGene[],
  controllers: [
    { id: 'drive', kind: 'sequence', steps: [{ duration: 8, value: -1 }, { duration: 10, value: 0 }], loop: false },
    { id: 'raise', kind: 'sequence', steps: [{ duration: 8, value: -1 }, { duration: 10, value: 1 }], loop: false },
  ],
  lineage: { parents: [], generation: 0, operator: 'manual' },
};

/**
 * Plain two-wheel cart with large (0.38 m) wheels and a heavy 1 m deck plate: big wheels roll over both logs, the step,
 * the rubble and the see-saw. Evolution stalls at the 28 cm log because random wheels are small.
 */
const BIG_WHEEL_CART: Genome = {
  formatVersion: 1, id: 'ref-big-wheel-cart', gears: [], sensors: [],
  parts: [
    part({ id: 'ch', kind: 'plate', x: 0, y: 0, angle: 0, width: 1.0, height: 0.08, density: 450, friction: 0.6 }),
    part({ id: 'w0', kind: 'wheel', x: -0.4, y: 0, angle: 0, radius: 0.38, density: 40, friction: 1.0, layer: 1 }),
    part({ id: 'w1', kind: 'wheel', x: 0.4, y: 0, angle: 0, radius: 0.38, density: 40, friction: 1.0, layer: 1 }),
  ],
  joints: [
    { id: 'a0', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w0' }, anchorA: { x: -0.4, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor('c', 150, 12) },
    { id: 'a1', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w1' }, anchorA: { x: 0.4, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor('c', 150, 12) },
  ] as JointGene[],
  controllers: [{ id: 'c', kind: 'constant', value: -1 }],
  lineage: { parents: [], generation: 0, operator: 'manual' },
};

describe('robotics reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('robo-shape-shifter: a cart with a folding mast drives through and stands 1.8 m tall', () => {
    const nominal = evaluateGenome(realRuntimeDeps, roboShapeShifter, SHAPE_SHIFTER, { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.fitness).toBeGreaterThan(0.9);
    const robust = evaluateGenome(realRuntimeDeps, roboShapeShifter, SHAPE_SHIFTER, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    expect(robust.fitnessWorst).toBeGreaterThan(0.9);
  }, 120_000);

  it('robo-obstacle-course: a big-wheel cart finishes the whole course in every variation', () => {
    const nominal = evaluateGenome(realRuntimeDeps, roboObstacleCourse, BIG_WHEEL_CART, { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.fitness).toBeGreaterThan(0.85);
    const robust = evaluateGenome(realRuntimeDeps, roboObstacleCourse, BIG_WHEEL_CART, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    expect(robust.fitnessWorst).toBeGreaterThan(0.85);
  }, 120_000);
});
