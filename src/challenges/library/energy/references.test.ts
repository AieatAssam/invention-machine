/**
 * Hand-built reference solutions for energy briefs whose evolution is slow or stalls: proof that each is solvable
 * under the real physics stack. Each genome is evaluated through the same validator and runtime as the app, nominal
 * and across all variations.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChallengeSpec, Genome, JointGene, PartGene } from '../../../core';
import { validateChallenge } from '../../../challenge';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { beam, genome, plate, weld } from '../transmission/refkit';
import { energyEfficientLift } from './efficientLift';
import { energyStoreSpring } from './storeSpring';
import { energyVibration } from './vibration';

function check(spec: ChallengeSpec, g: Genome, variation: number | 'all' = 0) {
  const v = validateChallenge(spec);
  expect(v.ok).toBe(true);
  const issues = realRuntimeDeps.genomeOps.validate(g, genomeContextFor(v.spec!)).filter((i) => i.severity === 'error');
  expect(issues).toEqual([]);
  return evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1, variation });
}

/**
 * A 1.1 kg balance mass on a 0.2 m arm welded to the rotor hub, opposite the eccentric lump (the lump sits at +x on
 * the rotor). The mass is tuned so the rotor's centre of mass sits on its axis (rms frame velocity ≈ 0.002–0.004 m/s).
 */
function balanceMass(): Genome {
  const armLen = 0.2, balanceKg = 1.1, PLATE = 0.12; // rotor centre sits 0.1 m below the spawn point
  return genome([
    beam('arm', -armLen / 2, -0.1, armLen, 0.03, { density: 40 }),
    plate('bal', -armLen, -0.1, PLATE, PLATE, { density: balanceKg / (PLATE * PLATE) }),
  ], [
    weld('hub', 'mount:rotor-hub', 'arm', { x: 0, y: 0 }, { x: armLen / 2, y: 0 }),
    weld('tip', 'arm', 'bal', { x: -armLen / 2, y: 0 }, { x: 0, y: 0 }),
  ]);
}

/**
 * Ground jack for energy-efficient-lift: a 6 kg plate (density 300 kg/m², 0.4 m wide) on a vertical prismatic joint whose
 * base is anchor 3. A position servo at 0.933 of the 0–1.5 m slide (speed cap 0.3 m/s) drives the plate up under the
 * payload lug (the lug bottom is 0.24 m up; the plate reaches it after 0.155 m of travel). The servo keeps the plate at its
 * target, so the payload is held at ≈ 1.29 m without a latch. The 6 kg plate adds the lift's own weight to the energy
 * in, which is why the efficiency is about 0.6–0.7 rather than 0.9.
 */
function groundJack(): Genome {
  const SP = { x: 0.2, y: 1.0 };
  const lifter = plate('lifter', 0.8 - SP.x, 0.06 - SP.y, 0.4, 0.05, { density: 300, friction: 0.8 });
  const jack = {
    id: 'jack', kind: 'prismatic', a: { mount: 'anchor-3' }, b: { part: 'lifter' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.2, y: 0 },
    axis: { x: 0, y: 1 }, limits: [0, 1.5], motor: { mode: 'position', maxTorque: 600, maxSpeed: 0.3, controller: 'drive' },
  } as unknown as JointGene;
  return genome([lifter], [jack], {
    controllers: [{ id: 'drive', kind: 'sequence', loop: false, steps: [{ duration: 14, value: 0.933 }] }],
  } as Partial<Genome>);
}

/**
 * Twin ground jacks for energy-store-spring: two 0.44 m plates (density 120 kg/m², layers 0 and 1) on vertical prismatic
 * slides from anchor-right, each on a position servo at 0.7 of its 0–1.2 m slide (speed cap 0.6 m/s, torque cap 250 N·m).
 * Both plates push the ballast's lifting lug up, which lifts the 20 kg ballast and winds the spring. The ballast guide's
 * 230 N brake holds it at the top when the motors are released, so the stored energy is kept after the jacks stop.
 */
function twinJacks(): Genome {
  const SP = { x: 0.3, y: 0.8 };
  const mk = (id: string, layer: number): PartGene => plate(id, 0.7 - SP.x, 0.06 - SP.y, 0.44, 0.05, { density: 120, friction: 0.8, layer } as never) as PartGene;
  const jack = (id: string, part: string): JointGene => ({
    id, kind: 'prismatic', a: { mount: 'anchor-right' }, b: { part }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.2, y: 0 },
    axis: { x: 0, y: 1 }, limits: [0, 1.2], motor: { mode: 'position', maxTorque: 250, maxSpeed: 0.6, controller: 'drive' },
  } as unknown as JointGene);
  return genome([mk('plateA', 0), mk('plateB', 1)], [jack('jackA', 'plateA'), jack('jackB', 'plateB')], {
    controllers: [{ id: 'drive', kind: 'sequence', loop: false, steps: [{ duration: 14, value: 0.7 }] }],
  } as Partial<Genome>);
}

describe('energy reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('energy-vibration: a balance mass on the rotor hub solves every variation', () => {
    const nominal = check(energyVibration, balanceMass(), 0);
    expect(nominal.score.success).toBe(true);
    expect(nominal.fitness).toBeGreaterThan(0.95);
    const robust = check(energyVibration, balanceMass(), 'all');
    expect(robust.score.success).toBe(true);
    expect(robust.fitnessWorst).toBeGreaterThan(0.95);
  }, 120_000);

  it('energy-efficient-lift: a ground jack pushes the lug up 1.2 m+ and holds it on every variation', () => {
    const r = check(energyEfficientLift, groundJack(), 'all');
    expect(r.score.success).toBe(true);
    expect(r.score.metrics.lift as number).toBeGreaterThan(1.2);
    expect(r.score.metrics.efficiency as number).toBeGreaterThan(0.55);
  }, 120_000);

  it('energy-store-spring: twin ground jacks lift the ballast and store energy on every variation', () => {
    const r = check(energyStoreSpring, twinJacks(), 'all');
    expect(r.score.success).toBe(true);
    expect(r.score.metrics.stored as number).toBeGreaterThan(150);
  }, 120_000);

  it('energy-store-spring: a do-nothing machine (no parts) does not solve it', () => {
    const v = validateChallenge(energyStoreSpring);
    expect(v.ok).toBe(true);
    const r = evaluateGenome(realRuntimeDeps, v.spec!, genome([], []), { seed: 1, variation: 0 });
    expect(r.score.success).toBe(false);
  }, 120_000);

  it('energy-efficient-lift: a do-nothing machine (no parts) does not solve it', () => {
    const v = validateChallenge(energyEfficientLift);
    expect(v.ok).toBe(true);
    const r = evaluateGenome(realRuntimeDeps, v.spec!, genome([], []), { seed: 1, variation: 0 });
    expect(r.score.success).toBe(false);
  }, 120_000);
});
