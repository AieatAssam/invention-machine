/**
 * Hand-built reference solutions: proof that the experimental challenges which evolution does not (reliably) solve in
 * an interactive budget are solvable with ordinary mechanisms under the real physics. Each test builds the machine by
 * hand (machine build frame, relative to `build.spawn`), checks it is a valid genome, evaluates the NOMINAL challenge
 * (variation 0, seed 1) and asserts success plus a fitness floor.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChallengeSpec, ControllerGene, Genome, JointGene, MotorGene, PartGene } from '../../../core';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { expChangingWorld, expDamage, expMinimalCarrier, expMultitask, expProcedural, expThreeParts } from './index';

const part = (p: Omit<PartGene, 'friction' | 'restitution' | 'density' | 'layer'> & Partial<PartGene>): PartGene =>
  ({ friction: 0.9, restitution: 0.05, density: 60, layer: 0, ...p } as PartGene);
const motor = (controller: string, maxTorque: number, maxSpeed: number): MotorGene => ({ mode: 'velocity', maxTorque, maxSpeed, controller });
const genome = (id: string, parts: PartGene[], joints: JointGene[], controllers: ControllerGene[]): Genome => ({
  formatVersion: 1, id, parts, joints, gears: [], sensors: [], controllers, lineage: { parents: [], generation: 0, operator: 'manual' },
});
const FULL_AHEAD: ControllerGene = { id: 'c', kind: 'constant', value: -1 };

/**
 * Two-wheel cart: chassis plate pinned to two wheels of radius `r` at ±`half`, wheel bottoms 5 mm above the floor of
 * an envelope whose floor is `spawnY` below the spawn. `driven` wheels carry a velocity motor (rear first).
 */
function cart(id: string, spawnY: number, r: number, half: number, driven: 1 | 2, torque: number, speed: number, chassisDensity: number, controller = FULL_AHEAD, grip = { wheel: 1.0, chassis: 0.6 }): Genome {
  const cy = -spawnY + r + 0.005;
  return genome(id, [
    part({ id: 'ch', kind: 'plate', x: 0, y: cy, angle: 0, width: 2 * half + 0.2, height: 0.08, density: chassisDensity, friction: grip.chassis }),
    part({ id: 'w0', kind: 'wheel', x: -half, y: cy, angle: 0, radius: r, density: 40, friction: grip.wheel, layer: 1 }),
    part({ id: 'w1', kind: 'wheel', x: half, y: cy, angle: 0, radius: r, density: 40, friction: grip.wheel, layer: 1 }),
  ], [
    { id: 'a0', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w0' }, anchorA: { x: -half, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor(controller.id, torque, speed) },
    { id: 'a1', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w1' }, anchorA: { x: half, y: 0 }, anchorB: { x: 0, y: 0 }, motor: driven === 2 ? motor(controller.id, torque, speed) : null },
  ], [controller]);
}

/**
 * Damage-tolerant cart: four driven 0.3 m wheels under a 2.6 m chassis, each wheel on FOUR coaxial pins (redundant
 * bearings, only the first carries the motor). A random joint break can only cut one bearing or one motor: no part
 * falls off (a part left behind would freeze the "whole machine" progress), and the remaining driven wheels carry on.
 * Motors are capped at 10 rad/s (3 m/s): at full speed (12 rad/s) the cart reaches the end wall at x = 34 too soon after
 * the second break to score much "after" progress (measured after 2026-12-11 contact tightening: 6.6 m at 12 rad/s,
 * 10.8 m at 10 rad/s).
 */
function damageCart(): Genome {
  const R = 0.3, cy = -0.7 + R, xs = [-1.05, -0.35, 0.35, 1.05];
  const parts: PartGene[] = [part({ id: 'ch', kind: 'plate', x: 0, y: cy, angle: 0, width: 2.6, height: 0.08, density: 120, friction: 0.3 })];
  const joints: JointGene[] = [];
  xs.forEach((x, i) => {
    parts.push(part({ id: `w${i}`, kind: 'wheel', x, y: cy, angle: 0, radius: R, density: 40, friction: 1.0, layer: 1 }));
    for (let k = 0; k < 4; k++) {
      joints.push({ id: `a${i}${k}`, kind: 'revolute', a: { part: 'ch' }, b: { part: `w${i}` }, anchorA: { x, y: 0 }, anchorB: { x: 0, y: 0 }, motor: k === 0 ? motor('c', 120, 10) : null });
    }
  });
  return genome('ref-damage-tolerant', parts, joints, [FULL_AHEAD]);
}

/**
 * Featherweight carrier: one 0.8 × 0.04 m deck beam welded on two 0.2 m struts, each strut pinned to a 0.12 m driven wheel,
 * about 0.14 m² of material for a 15 kg crate. The struts lift the deck 0.16 m so its top (y 0.30) clears the wheel tops
 * (y 0.24) and the crate rides on the deck, not on the spinning tyres. (The pre-2026-12-11 reference pinned the wheels
 * straight to a deck at axle height, so the crate rested on the tyre tops; with the tightened contacts the tyres walk it
 * off the front at x = 4.9, carried 0 m, measured.)
 */
function carrier(): Genome {
  const R = 0.12, cy = -0.6 + R, half = 0.3, rise = 0.16, strut = rise + 0.04;
  return genome('ref-featherweight', [
    part({ id: 'deck', kind: 'beam', x: 0, y: cy + rise, angle: 0, length: 0.8, thickness: 0.04 }),
    part({ id: 's0', kind: 'beam', x: -half, y: cy + rise / 2, angle: Math.PI / 2, length: strut, thickness: 0.04 }),
    part({ id: 's1', kind: 'beam', x: half, y: cy + rise / 2, angle: Math.PI / 2, length: strut, thickness: 0.04 }),
    part({ id: 'w0', kind: 'wheel', x: -half, y: cy, angle: 0, radius: R, friction: 1.0, layer: 1 }),
    part({ id: 'w1', kind: 'wheel', x: half, y: cy, angle: 0, radius: R, friction: 1.0, layer: 1 }),
  ], [
    { id: 'k0', kind: 'weld', a: { part: 'deck' }, b: { part: 's0' }, anchorA: { x: -half, y: 0 }, anchorB: { x: rise / 2, y: 0 } },
    { id: 'k1', kind: 'weld', a: { part: 'deck' }, b: { part: 's1' }, anchorA: { x: half, y: 0 }, anchorB: { x: rise / 2, y: 0 } },
    { id: 'a0', kind: 'revolute', a: { part: 's0' }, b: { part: 'w0' }, anchorA: { x: -rise / 2, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor('c', 60, 6) },
    { id: 'a1', kind: 'revolute', a: { part: 's1' }, b: { part: 'w1' }, anchorA: { x: -rise / 2, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor('c', 60, 6) },
  ], [FULL_AHEAD]);
}

/**
 * Two jobs: a 0.45 m-wheel cart (grippy tyres, wheels capped at 8 rad/s) rams the crate (1.6 s full ahead), backs off (0.8 s),
 * rams again, backs off, then charges: the third impact leaves the crate in the bay and the cart climbs over it and on up the
 * 35 cm step. (Before the 2026-12-11 contact tightening the schedule was 1.2/0.8/1.4/0.8 s at 10 rad/s; with stiffer contacts
 * those rams tumble the crate short of the bay, at x = 5.08. At 8 rad/s every first ram of 1.4-2.0 s and second ram of
 * 1.4-2.2 s parks it, measured.)
 */
const RAM: ControllerGene = {
  id: 'c', kind: 'sequence', loop: false,
  steps: [{ duration: 1.6, value: -1 }, { duration: 0.8, value: 1 }, { duration: 1.6, value: -1 }, { duration: 0.8, value: 1 }, { duration: 30, value: -1 }],
};

function check(spec: ChallengeSpec, g: Genome) {
  const issues = realRuntimeDeps.genomeOps.validate(g, genomeContextFor(spec)).filter((i) => i.severity === 'error');
  expect(issues).toEqual([]);
  const r = evaluateGenome(realRuntimeDeps, spec, g, { seed: 1 });
  expect(r.valid).toBe(true);
  expect(r.score.success).toBe(true);
  return r;
}

describe('experimental reference solutions (hand-built genomes)', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('exp-three-parts: plate + two 0.35 m wheels, one motor (3 parts, 2 joints) clears curbs, ramp and shelf (solved)', () => {
    const r = check(expThreeParts, cart('ref-three-parts', 0.6, 0.35, 0.5, 1, 120, 12, 100));
    expect(r.score.metrics.parts).toBe(3);
    expect(r.fitness).toBeGreaterThan(0.8);
  }, 60_000);

  it('exp-procedural: a big-wheel (0.36 m) cart rolls over the nominal gauntlet (solved)', () => {
    expect(check(expProcedural, cart('ref-procedural', 0.7, 0.36, 0.55, 2, 150, 12, 300)).fitness).toBeGreaterThan(0.85);
  }, 60_000);

  it('exp-changing-world: the same big-wheel cart keeps going through the gravity changes (solved)', () => {
    expect(check(expChangingWorld, cart('ref-changing-world', 0.7, 0.36, 0.55, 2, 150, 12, 300)).fitness).toBeGreaterThan(0.85);
  }, 60_000);

  it('exp-damage: a four-wheel-drive cart on redundant bearings survives both joint breaks (solved)', () => {
    const r = check(expDamage, damageCart());
    expect(r.score.metrics.broken).toBe(2);
    expect(r.fitness).toBeGreaterThan(0.75);
  }, 60_000);

  it('exp-minimal-carrier: a 0.14 m² strut-deck-and-wheels carrier takes the crate 8 m (solved, also meets the ultralight limit)', () => {
    const r = check(expMinimalCarrier, carrier());
    expect(r.score.metrics.area).toBeLessThan(0.2);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 60_000);

  it('exp-multitask: a ramming cart parks the crate in the bay, climbs over it and onto the step (solved)', () => {
    const r = check(expMultitask, cart('ref-multitask', 0.7, 0.45, 0.6, 2, 120, 8, 200, RAM, { wheel: 1.5, chassis: 0.3 }));
    expect(r.fitness).toBeGreaterThan(0.95);
  }, 60_000);
});
