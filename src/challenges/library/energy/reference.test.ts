/**
 * Hand-built reference solutions: proof that energy challenges whose default
 * difficulty evolution does not (reliably) solve in an interactive budget are
 * nevertheless solvable with ordinary mechanisms under the real physics.
 * Each reference is a plain JSON genome; it is evaluated nominally and across
 * all variations (robust).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChallengeSpec, Genome, PartGene, JointGene, ControllerGene } from '../../../core';
import { evaluateGenome } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { energyFlywheel } from './flywheel';
import { energyPowerClimb } from './powerClimb';
import { energyTransmissionEfficiency } from './transmissionEfficiency';

function genome(id: string, parts: PartGene[], joints: JointGene[], controllers: ControllerGene[] = []): Genome {
  return { formatVersion: 1, id, parts, joints, gears: [], sensors: [], controllers, lineage: { parents: [], generation: 0, operator: 'manual' } };
}

/** A 29 kg, 0.6 m disc welded to the shaft hub. */
const FLYWHEEL = genome('ref-flywheel',
  [{ id: 'disc', kind: 'wheel', x: 0, y: 0, angle: 0, radius: 0.6, density: 26, friction: 0.5, restitution: 0.1, layer: 0 }],
  [{ id: 'hub', kind: 'weld', a: { mount: 'shaft-hub' }, b: { part: 'disc' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 } }]);

/** A light two-wheel cart, both wheels driven at full speed: the power cap sets its climbing speed. */
const CART = genome('ref-cart',
  [
    { id: 'ch', kind: 'plate', x: 0, y: 0, angle: 0, width: 1, height: 0.08, density: 60, friction: 0.6, restitution: 0.05, layer: 0 },
    { id: 'w0', kind: 'wheel', x: -0.4, y: 0, angle: 0, radius: 0.15, density: 60, friction: 1, restitution: 0.05, layer: 1 },
    { id: 'w1', kind: 'wheel', x: 0.4, y: 0, angle: 0, radius: 0.15, density: 60, friction: 1, restitution: 0.05, layer: 1 },
  ],
  [
    { id: 'a0', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w0' }, anchorA: { x: -0.4, y: 0 }, anchorB: { x: 0, y: 0 }, motor: { mode: 'velocity', maxTorque: 20, maxSpeed: 15, controller: 'c' } },
    { id: 'a1', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w1' }, anchorA: { x: 0.4, y: 0 }, anchorB: { x: 0, y: 0 }, motor: { mode: 'velocity', maxTorque: 20, maxSpeed: 15, controller: 'c' } },
  ],
  [{ id: 'c', kind: 'constant', value: -1 }]);

const rod = (id: string, x: number, y: number, angle: number, length: number, layer: number): PartGene =>
  ({ id, kind: 'beam', x, y, angle, length, thickness: 0.04, density: 40, friction: 0.5, restitution: 0.1, layer });
const pin = (id: string, a: JointGene['a'], b: JointGene['b'], ax: number, bx: number): JointGene =>
  ({ id, kind: 'revolute', a, b, anchorA: { x: ax, y: 0 }, anchorB: { x: bx, y: 0 } });

/**
 * "Quartered" coupling rods, as on a steam locomotive: one rod joins the two crank pins, a second joins two short
 * cranks welded to the hubs at 90°, so the pair never sits on a dead centre together. 1:1, efficiency ≈ 0.96–1.
 */
const TWIN_RODS = genome('ref-twin-rods',
  [rod('rod', 0.12, 0, 0, 0.6, 0), rod('c1', -0.3, 0.07, Math.PI / 2, 0.18, 1), rod('c2', 0.3, 0.07, Math.PI / 2, 0.18, 1), rod('rod2', 0, 0.12, 0, 0.6, 2)],
  [
    pin('j1', { mount: 'input-pin' }, { part: 'rod' }, 0, -0.3),
    pin('j2', { mount: 'output-pin' }, { part: 'rod' }, 0, 0.3),
    { id: 'h1', kind: 'weld', a: { mount: 'input-hub' }, b: { part: 'c1' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.07, y: 0 } },
    { id: 'h2', kind: 'weld', a: { mount: 'output-hub' }, b: { part: 'c2' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.07, y: 0 } },
    pin('j3', { part: 'c1' }, { part: 'rod2' }, 0.05, -0.3),
    pin('j4', { part: 'c2' }, { part: 'rod2' }, 0.05, 0.3),
  ]);

const CASES: [ChallengeSpec, Genome, number][] = [
  [energyTransmissionEfficiency, TWIN_RODS, 0.9],
  [energyFlywheel, FLYWHEEL, 0.9],
  [energyPowerClimb, CART, 0.9],
];

describe('energy reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  for (const [spec, g, minFitness] of CASES) {
    it(`${spec.id}: ${g.id} solves the default difficulty (nominal and robust)`, () => {
      const nominal = evaluateGenome(realRuntimeDeps, spec, g, { seed: 1 });
      expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
      expect(nominal.score.success).toBe(true);
      expect(nominal.fitness).toBeGreaterThan(minFitness);
      const robust = evaluateGenome(realRuntimeDeps, spec, g, { seed: 1, variation: 'all' });
      expect(robust.score.success).toBe(true);
      expect(robust.fitnessWorst).toBeGreaterThan(minFitness);
    }, 120_000);
  }
});
