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
import { locoDescent } from './descent';
import { locoSlippery } from './slippery';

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
const LIGHT_CART_OPTIONS: CartOptions = {
  spawn: { x: 1.5, y: 0.7 }, radius: 0.35, halfTrack: 0.45, chassisWidth: 1.0, chassisHeight: 0.12, chassisDensity: 70, wheelDensity: 20, torque: 50, speed: 8,
};
const LIGHT_CART = wheelCart('ref-light-cart', LIGHT_CART_OPTIONS);

/**
 * Long-chassis cart: a 3.3 m chassis carried on two 0.55 m wheels 2.4 m apart (50 kg). Verified in the real simulation to
 * cross all three gaps (0.4, 0.8 and 1.2 m) without dropping into the pit, in nominal and every robust variation.
 */
const GAP_CART = wheelCart('ref-gap-cart', {
  spawn: { x: 1.6, y: 0.7 }, centerX: 1.8, radius: 0.55, halfTrack: 1.2, chassisWidth: 3.3, chassisHeight: 0.12, chassisDensity: 30, wheelDensity: 20, torque: 150, speed: 8,
});

interface SprungCartOptions extends CartOptions {
  /** Suspension stiffness (N/m), damping (N·s/m) and travel (m) of each wheel carriage. */
  stiffness: number;
  damping: number;
  travel: number;
  /** Rigid chassis: the carriages are welded instead of sliding (no suspension). */
  rigid?: boolean;
  /** Omit the drive motors (an unpowered machine). */
  unpowered?: boolean;
}

/**
 * Sprung cart: as wheelCart, but each wheel rides in a carriage on a prismatic joint (suspension) hung from the chassis.
 * The wheel centre sits at mid-travel at build, so the spring starts at rest.
 */
function sprungCart(id: string, o: SprungCartOptions): Genome {
  const wy = o.radius + 0.02 + o.travel / 2;
  const cb = wy + 0.04;
  const cy = cb + o.chassisHeight / 2;
  const cx = o.centerX ?? o.spawn.x;
  const rel = (x: number, y: number) => ({ x: +(x - o.spawn.x).toFixed(4), y: +(y - o.spawn.y).toFixed(4) });
  const parts: PartGene[] = [part({ id: 'chassis', kind: 'plate', ...rel(cx, cy), angle: 0, width: o.chassisWidth, height: o.chassisHeight, density: o.chassisDensity, friction: 0.8, layer: 0 })];
  const joints: JointGene[] = [];
  const controllers: ControllerGene[] = [];
  ([[0, -o.halfTrack], [1, o.halfTrack]] as const).forEach(([i, dx]) => {
    const carriage = `fork${i}`, wheelId = `w${i}`;
    parts.push(part({ id: carriage, kind: 'plate', ...rel(cx + dx, wy), angle: 0, width: 0.06, height: 0.08, density: 40, friction: 0.8, layer: 1 + i }));
    parts.push(part({ id: wheelId, kind: 'wheel', ...rel(cx + dx, wy), angle: 0, radius: o.radius, density: o.wheelDensity, friction: 1.0, layer: 1 + i }));
    const anchorA = { x: dx, y: -o.chassisHeight / 2 };
    const anchorB = { x: 0, y: 0.04 };
    if (o.rigid) {
      joints.push({ id: `mount${i}`, kind: 'weld', a: { part: 'chassis' }, b: { part: carriage }, anchorA, anchorB } as JointGene);
    } else {
      joints.push({ id: `susp${i}`, kind: 'prismatic', a: { part: 'chassis' }, b: { part: carriage }, anchorA, anchorB, axis: { x: 0, y: -1 }, limits: [0, o.travel], stiffness: o.stiffness, damping: o.damping, restPosition: o.travel / 2 } as JointGene);
    }
    const motor = o.unpowered ? undefined : { mode: 'velocity' as const, maxTorque: o.torque, maxSpeed: o.speed, controller: `c${i}` };
    joints.push({ id: `axle${i}`, kind: 'revolute', a: { part: carriage }, b: { part: wheelId }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, ...(motor ? { motor } : {}) } as JointGene);
    controllers.push({ id: `c${i}`, kind: 'constant', value: -1 } as ControllerGene);
  });
  return { formatVersion: 1, id, gears: [], sensors: [], parts, joints, controllers, lineage: { parents: [], generation: 0, operator: 'manual' } };
}

/**
 * Sprung descent cart: a 1.1 m chassis on two 0.337 m wheels, each on a 0.562 m prismatic suspension (k = 3315 N/m,
 * c = 208 N·s/m), 29.9 N·m velocity drive. Roll off each 70 cm ledge with the springs absorbing the landing.
 * Re-tuned 2026-12-11 after the contact tightening (stiffer contacts no longer smear the rigid wheel / ledge-edge
 * impacts over several steps): the previous cart (0.232 m wheels, k = 1112, c = 42) peaked at 207 m/s² nominal,
 * measured. This one was found by a seeded random search over the same sprungCart parameters (nominal + 4 variations),
 * then checked on 12 random ±5 % perturbations of every parameter: all 13 succeed in every variation, worst peak
 * 156 m/s², measured. Peak COM acceleration of this exact cart: at most 142 m/s² over the five variations (limit 180).
 * All values are rounded to 3 decimals.
 */
const DESCENT_OPTIONS: SprungCartOptions = {
  spawn: { x: 1.4, y: 0.7 }, radius: 0.337, halfTrack: 0.357, chassisWidth: 1.097, chassisHeight: 0.12, chassisDensity: 238.699,
  wheelDensity: 24.44, torque: 29.944, speed: 8.747, stiffness: 3314.585, damping: 208.22, travel: 0.562,
};
const DESCENT_CART = sprungCart('ref-descent-cart', DESCENT_OPTIONS);

/**
 * Naive baseline: a rigid cart (carriages welded to the chassis, no suspension) with its own tuned wheels and drive.
 * It descends the four ledges but lands at about 270 m/s² peak COM acceleration, so it fails the 180 m/s² limit.
 */
const DESCENT_RIGID = sprungCart('ref-descent-rigid', {
  spawn: { x: 1.4, y: 0.7 }, radius: 0.2918, halfTrack: 0.4104, chassisWidth: 0.9383, chassisHeight: 0.12, chassisDensity: 56.8078,
  wheelDensity: 21.089, torque: 58.206, speed: 5.093, stiffness: 0, damping: 0, travel: 0.3909, rigid: true,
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

  it('loco-descent: the sprung cart lands all four ledges under the 180 m/s² peak limit, nominal and in every variation', () => {
    const nominal = check(locoDescent, DESCENT_CART);
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.score.metrics.peakAccel as number).toBeLessThan(180);
    expect(nominal.score.metrics.descended as number).toBeGreaterThan(0.99);
    const robust = evaluateGenome(realRuntimeDeps, locoDescent, DESCENT_CART, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    for (const v of [0, 1, 2, 3, 4]) expect(evaluateGenome(realRuntimeDeps, locoDescent, DESCENT_CART, { seed: 1, variation: v }).score.success).toBe(true);
  }, 240_000);

  it('loco-slippery: the light wheel cart rolls over the 3° roller bed (≥ 9 m of rollers) in nominal and every variation', () => {
    const nominal = check(locoSlippery, LIGHT_CART);
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.score.metrics.distance as number).toBeGreaterThan(12);
    const robust = evaluateGenome(realRuntimeDeps, locoSlippery, LIGHT_CART, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    for (const v of [0, 1, 2, 3, 4]) expect(evaluateGenome(realRuntimeDeps, locoSlippery, LIGHT_CART, { seed: 1, variation: v }).score.success).toBe(true);
  }, 240_000);

  it('loco-slippery: a cart on 25 cm wheels spins the rollers and stalls; an unpowered block does not move', () => {
    const small = check(locoSlippery, wheelCart('ref-slippery-small-wheels', { ...LIGHT_CART_OPTIONS, radius: 0.25 }));
    expect(small.valid, JSON.stringify(small.integrity)).toBe(true);
    expect(small.score.success).toBe(false);
    expect(small.score.metrics.distance as number).toBeLessThan(8);
    const block: Genome = { formatVersion: 1, id: 'ref-slippery-block', gears: [], sensors: [], controllers: [], joints: [], lineage: { parents: [], generation: 0, operator: 'manual' },
      parts: [part({ id: 'block', kind: 'plate', x: 0, y: 0.1, angle: 0, width: 1.0, height: 0.2, density: 70, friction: 0.8, layer: 0 })] };
    const unpowered = check(locoSlippery, block);
    expect(unpowered.score.success).toBe(false);
    expect(unpowered.score.metrics.distance as number).toBeLessThan(0.5);
  }, 240_000);

  it('loco-descent: a rigid cart descends the ledges but fails the landing limit; an unpowered cart does not descend', () => {
    const rigid = check(locoDescent, DESCENT_RIGID);
    expect(rigid.valid, JSON.stringify(rigid.integrity)).toBe(true);
    expect(rigid.score.success).toBe(false);
    expect(rigid.score.metrics.descended as number).toBeGreaterThan(0.99);
    expect(rigid.score.metrics.peakAccel as number).toBeGreaterThan(180);
    const unpowered = check(locoDescent, sprungCart('ref-descent-unpowered', { ...DESCENT_OPTIONS, unpowered: true }));
    expect(unpowered.score.success).toBe(false);
    expect(unpowered.score.metrics.descended as number).toBeLessThan(0.1);
  }, 240_000);
});
