/**
 * Hand-built reference solutions: proof that precision challenges which
 * evolution only climbs (within an interactive budget) are genuinely solvable
 * with the real physics. Each genome is built in world coordinates and shifted
 * into the machine build frame (relative to `build.spawn`).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChallengeSpec, Genome, JointGene, PartGene } from '../../../core';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { pressForce, stage } from './index';

const MAT = { density: 60, friction: 0.7, restitution: 0.05, layer: 0 };

/** Build a genome from parts given in WORLD coordinates. */
function machine(spec: ChallengeSpec, id: string, parts: PartGene[], joints: JointGene[], controllers: Genome['controllers'], sensors: Genome['sensors'] = []): Genome {
  const { x: sx, y: sy } = spec.build.spawn;
  return {
    formatVersion: 1, id,
    parts: parts.map((p) => ({ ...p, x: p.x - sx, y: p.y - sy })),
    joints, gears: [], sensors, controllers,
    lineage: { parents: [], generation: 0, operator: 'manual' },
  };
}

function check(spec: ChallengeSpec, g: Genome) {
  const issues = realRuntimeDeps.genomeOps.validate(g, genomeContextFor(spec)).filter((i) => i.severity === 'error');
  expect(issues).toEqual([]);
  return evaluateGenome(realRuntimeDeps, spec, g, { seed: 1 });
}

/**
 * Series-elastic press: a position servo on the press pivot winds a torsional
 * spring (k = 80 N·m/rad) that pushes a ram onto the anvil's side face. A
 * three-step sequence sets the servo angle, hence the spring wind-up, hence
 * the force (calibrated: F ≈ 154 + 210·s N).
 */
const pressRef = machine(pressForce, 'press-ref', [
  { id: 'drive', kind: 'beam', ...MAT, x: 0.75, y: 0.9, angle: 0, length: 0.5, thickness: 0.05 },
  { id: 'ram', kind: 'beam', ...MAT, x: 1.0, y: 0.65, angle: -Math.PI / 2, length: 0.5, thickness: 0.05 },
], [
  { id: 'j-drive', kind: 'revolute', a: { mount: 'press-pivot' }, b: { part: 'drive' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0.25, y: 0 },
    limits: [0, 2], motor: { mode: 'position', maxTorque: 80, maxSpeed: 4, controller: 'seq' } },
  { id: 'j-spring', kind: 'revolute', a: { part: 'drive' }, b: { part: 'ram' }, anchorA: { x: 0.25, y: 0 }, anchorB: { x: -0.25, y: 0 },
    stiffness: 80, damping: 3, restAngle: 0 },
], [
  { id: 'seq', kind: 'sequence', loop: false, steps: [{ duration: 4, value: -0.448 }, { duration: 4, value: -0.067 }, { duration: 4, value: -0.257 }] },
]);

/** Servo linear axis: a slider on a welded column, position-mode motor driven to a fixed stroke, pushes the carriage 0.85 m. */
const stageRef = machine(stage, 'stage-ref', [
  { id: 'column', kind: 'beam', ...MAT, x: 0.3, y: 0.55, angle: Math.PI / 2, length: 0.5, thickness: 0.06 },
  { id: 'ram', kind: 'plate', ...MAT, x: 0.54, y: 0.62, angle: 0, width: 0.58, height: 0.16 },
], [
  { id: 'fix', kind: 'weld', a: { mount: 'base' }, b: { part: 'column' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.25, y: 0 } },
  { id: 'slide', kind: 'prismatic', a: { part: 'column' }, b: { part: 'ram' }, anchorA: { x: 0.07, y: 0 }, anchorB: { x: -0.24, y: 0 },
    axis: { x: 0, y: -1 }, limits: [0, 0.858], motor: { mode: 'position', maxTorque: 120, maxSpeed: 0.5, controller: 'go' } },
], [{ id: 'go', kind: 'constant', value: 1 }]);

describe('precision reference solutions (hand-built genomes)', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('prec-contact-force: a series-elastic press follows the force staircase (solved)', () => {
    const r = check(pressForce, pressRef);
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 60_000);

  it('prec-stage-position: a servo slider places the carriage within ±5 mm (solved)', () => {
    const r = check(stage, stageRef);
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.95);
  }, 60_000);
});
