/**
 * Hand-built reference solutions for locomotion challenges that evolution has not (yet) solved in an interactive budget.
 * Each reference is an ordinary mechanism built under the challenge's own rules and checked with the real physics.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Genome, PartGene, JointGene, ControllerGene } from '../../../core';
import { evaluateGenome } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { locoLunar } from './lunar';

const part = (p: Omit<PartGene, 'friction' | 'restitution' | 'density' | 'layer'> & Partial<PartGene>): PartGene =>
  ({ friction: 0.9, restitution: 0.05, density: 40, layer: 1, ...p } as PartGene);
const motorVel = (maxTorque: number, maxSpeed: number, controller: string) => ({ mode: 'velocity' as const, maxTorque, maxSpeed, controller });

/**
 * Lunar cart: a 1 m, 12 cm chassis carried on two 35 cm wheels (friction 1.0, 20 kg/m² areal density). Each wheel has
 * its own velocity motor (60 N·m, 8 rad/s) driven at full speed. In 1.62 m/s² gravity the regolith bumps barely slow it.
 */
const LUNAR_CART: Genome = {
  formatVersion: 1, id: 'ref-lunar-cart', gears: [], sensors: [],
  parts: [
    part({ id: 'chassis', kind: 'plate', x: 0, y: -0.27, angle: 0, width: 1.0, height: 0.12, density: 100, friction: 0.8, layer: 0 }),
    part({ id: 'w0', kind: 'wheel', x: -0.45, y: -0.33, angle: 0, radius: 0.35, density: 20, friction: 1.0, layer: 1 }),
    part({ id: 'w1', kind: 'wheel', x: 0.45, y: -0.33, angle: 0, radius: 0.35, density: 20, friction: 1.0, layer: 2 }),
  ],
  joints: [
    { id: 'j0', kind: 'revolute', a: { part: 'chassis' }, b: { part: 'w0' }, anchorA: { x: -0.45, y: -0.06 }, anchorB: { x: 0, y: 0 }, motor: motorVel(60, 8, 'c0') },
    { id: 'j1', kind: 'revolute', a: { part: 'chassis' }, b: { part: 'w1' }, anchorA: { x: 0.45, y: -0.06 }, anchorB: { x: 0, y: 0 }, motor: motorVel(60, 8, 'c1') },
  ] as JointGene[],
  controllers: [
    { id: 'c0', kind: 'constant', value: -1 },
    { id: 'c1', kind: 'constant', value: -1 },
  ] as ControllerGene[],
  lineage: { parents: [], generation: 0, operator: 'manual' },
};

describe('locomotion reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('loco-lunar: a two-wheel cart crosses the regolith (≥ 16 m) in nominal and every robust variation', () => {
    const nominal = evaluateGenome(realRuntimeDeps, locoLunar, LUNAR_CART, { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.score.metrics.distance as number).toBeGreaterThan(16);
    const robust = evaluateGenome(realRuntimeDeps, locoLunar, LUNAR_CART, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    const deep = evaluateGenome(realRuntimeDeps, locoLunar, LUNAR_CART, { seed: 1, difficulty: 'deep-craters' });
    expect(deep.score.success).toBe(true);
  }, 240_000);
});
