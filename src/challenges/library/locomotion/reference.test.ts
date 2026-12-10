/**
 * Hand-built reference solutions for locomotion challenges that evolution has not (yet) solved in an interactive budget.
 * Each reference is an ordinary mechanism built under the challenge's own rules and checked with the real physics.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChallengeSpec, Genome, PartGene, JointGene, ControllerGene } from '../../../core';
import { evaluateGenome } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { locoLunar } from './lunar';
import { locoRough } from './rough';
import { locoStairs } from './stairs';
import { locoGaps } from './gaps';

const part = (p: Omit<PartGene, 'friction' | 'restitution' | 'density' | 'layer'> & Partial<PartGene>): PartGene =>
  ({ friction: 0.9, restitution: 0.05, density: 40, layer: 1, ...p } as PartGene);

interface CartOptions {
  /** Spawn point of the challenge (the build is placed relative to it). */
  spawn: { x: number; y: number };
  /** Wheel radius (m); the wheels rest on the ground at build. */
  radius: number;
  /** Half the distance between the two wheel axles (m). */
  halfTrack: number;
  /** Chassis width and height (m). */
  chassisWidth: number;
  chassisHeight: number;
  chassisDensity: number;
  wheelDensity: number;
  /** Motor torque per wheel (N·m) and target wheel speed (rad/s). */
  torque: number;
  speed: number;
  /** Chassis / axle centre x (absolute); defaults to the spawn x. */
  centerX?: number;
}

/**
 * Two-wheel cart: one plate chassis hung over two wheels on velocity motors (one per wheel) that run at full speed
 * forward. Coordinates are built on the ground at y = 0 (absolute) and converted to the spawn-relative frame.
 */
function wheelCart(id: string, o: CartOptions): Genome {
  const wy = o.radius + 0.02;
  const cy = wy + o.chassisHeight / 2;
  const cx = o.centerX ?? o.spawn.x;
  const rel = (x: number, y: number) => ({ x: +(x - o.spawn.x).toFixed(4), y: +(y - o.spawn.y).toFixed(4) });
  const cp = rel(cx, cy);
  const w0 = rel(cx - o.halfTrack, wy);
  const w1 = rel(cx + o.halfTrack, wy);
  const motor = (controller: string) => ({ mode: 'velocity' as const, maxTorque: o.torque, maxSpeed: o.speed, controller });
  return {
    formatVersion: 1, id, gears: [], sensors: [],
    parts: [
      part({ id: 'chassis', kind: 'plate', x: cp.x, y: cp.y, angle: 0, width: o.chassisWidth, height: o.chassisHeight, density: o.chassisDensity, friction: 0.8, layer: 0 }),
      part({ id: 'w0', kind: 'wheel', x: w0.x, y: w0.y, angle: 0, radius: o.radius, density: o.wheelDensity, friction: 1.0, layer: 1 }),
      part({ id: 'w1', kind: 'wheel', x: w1.x, y: w1.y, angle: 0, radius: o.radius, density: o.wheelDensity, friction: 1.0, layer: 2 }),
    ],
    joints: [
      { id: 'j0', kind: 'revolute', a: { part: 'chassis' }, b: { part: 'w0' }, anchorA: { x: -o.halfTrack, y: -o.chassisHeight / 2 }, anchorB: { x: 0, y: 0 }, motor: motor('c0') },
      { id: 'j1', kind: 'revolute', a: { part: 'chassis' }, b: { part: 'w1' }, anchorA: { x: o.halfTrack, y: -o.chassisHeight / 2 }, anchorB: { x: 0, y: 0 }, motor: motor('c1') },
    ] as JointGene[],
    controllers: [
      { id: 'c0', kind: 'constant', value: -1 },
      { id: 'c1', kind: 'constant', value: -1 },
    ] as ControllerGene[],
    lineage: { parents: [], generation: 0, operator: 'manual' },
  };
}

/** Lunar cart: heavy chassis, 60 N·m motors (the lunar build limit). */
const LUNAR_CART = wheelCart('ref-lunar-cart', {
  spawn: { x: 1.4, y: 0.7 }, radius: 0.35, halfTrack: 0.45, chassisWidth: 1.0, chassisHeight: 0.12, chassisDensity: 100, wheelDensity: 20, torque: 60, speed: 8,
});

/**
 * Light cart (≈ 24 kg) with 50 N·m motors: fits every rough-terrain and stair build class (25 kg / 50 N·m compact class included).
 */
const LIGHT_CART = wheelCart('ref-light-cart', {
  spawn: { x: 1.5, y: 0.7 }, radius: 0.35, halfTrack: 0.45, chassisWidth: 1.0, chassisHeight: 0.12, chassisDensity: 70, wheelDensity: 20, torque: 50, speed: 8,
});

/**
 * Long-chassis cart: a 3.3 m chassis carried on two 0.55 m wheels 2.4 m apart (50 kg). Verified in the real simulation to
 * cross all three gaps (0.4, 0.8 and 1.2 m) without dropping into the pit, in nominal and every robust variation.
 */
const GAP_CART = wheelCart('ref-gap-cart', {
  spawn: { x: 1.6, y: 0.7 }, centerX: 1.8, radius: 0.55, halfTrack: 1.2, chassisWidth: 3.3, chassisHeight: 0.12, chassisDensity: 30, wheelDensity: 20, torque: 150, speed: 8,
});

describe('locomotion reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  const check = (spec: ChallengeSpec, genome: Genome, difficulty?: string) => evaluateGenome(realRuntimeDeps, spec, genome, { seed: 1, difficulty });

  it('loco-lunar: a two-wheel cart crosses the regolith (≥ 16 m) in nominal and every robust variation', () => {
    const nominal = check(locoLunar, LUNAR_CART);
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.score.metrics.distance as number).toBeGreaterThan(16);
    const robust = evaluateGenome(realRuntimeDeps, locoLunar, LUNAR_CART, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    expect(check(locoLunar, LUNAR_CART, 'deep-craters').score.success).toBe(true);
  }, 240_000);

  it('loco-rough: the light cart crosses the rough ground (≥ 14 m) in nominal, robust, boulder-field and compact builds', () => {
    const nominal = check(locoRough, LIGHT_CART);
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    const robust = evaluateGenome(realRuntimeDeps, locoRough, LIGHT_CART, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    expect(check(locoRough, LIGHT_CART, 'boulder-field').score.success).toBe(true);
    expect(check(locoRough, LIGHT_CART, 'small').score.success).toBe(true);
  }, 240_000);

  it('loco-stairs: the light cart drives up all eight steps onto the landing in nominal, robust, tall-step and weak builds', () => {
    const nominal = check(locoStairs, LIGHT_CART);
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    const robust = evaluateGenome(realRuntimeDeps, locoStairs, LIGHT_CART, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    expect(check(locoStairs, LIGHT_CART, 'tall-steps').score.success).toBe(true);
    expect(check(locoStairs, LIGHT_CART, 'weak').score.success).toBe(true);
  }, 240_000);

  it('loco-gaps: the long-chassis cart crosses all three gaps (rear point past the last edge) in nominal and every robust variation', () => {
    const nominal = check(locoGaps, GAP_CART);
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    const robust = evaluateGenome(realRuntimeDeps, locoGaps, GAP_CART, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
  }, 240_000);
});
