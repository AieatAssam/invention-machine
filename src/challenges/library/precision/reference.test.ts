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
import { camProfile, gimbal, holdAngle, indexing, isolation, pressForce, speed, stage, sync } from './index';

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

/**
 * Gravity-loaded idler: one free 0.52 m wheel dropped into the valley between the rims (the settle phase is not scored).
 * It is built 5 cm right of the centre line so it meets rim B a moment before rim A and rolls into the valley. Dropped
 * dead centre (the pre-2026-12-11 reference) it lands on both rims at once and, with the tightened contacts, rebounds
 * about 2 cm and is still airborne when scoring starts: the landing kicks A and B in opposite directions and leaves a
 * 0.2 rad phase offset (RMS 0.18, measured). Offsets of ±0.03-0.1 m all solve it (RMS ≤ 0.035 over the variations).
 */
const syncRef = machine(sync, 'sync-ref', [
  { id: 'idler', kind: 'wheel', density: 20, friction: 1, restitution: 0.02, layer: 0, x: 0.85, y: 1.76, angle: 0, radius: 0.52 },
], [], []);

/** Position-servo lever (1 m) under the vane; a three-step sequence sets the lever angle for each setpoint (calibrated). */
const holdRef = machine(holdAngle, 'hold-ref', [
  { id: 'lever', kind: 'beam', ...MAT, x: 1.05, y: 0.9, angle: 0, length: 1.0, thickness: 0.05 },
], [
  { id: 'j', kind: 'revolute', a: { mount: 'lever-pivot' }, b: { part: 'lever' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.5, y: 0 },
    limits: [0, 1.6], motor: { mode: 'position', maxTorque: 80, maxSpeed: 4, controller: 'seq' } },
], [
  { id: 'seq', kind: 'sequence', loop: false, steps: [{ duration: 4, value: -0.314 }, { duration: 4, value: 0.594 }, { duration: 4, value: -0.03 }] },
]);

/**
 * Sequenced rocker: a 0.7 m lever on the rocker pivot lifts the follower foot; a 12-step looping sequence drives a
 * position servo along the rise–dwell–return–dwell law (lift q ↔ lever angle atan((0.072 + q) / 0.55)), sampled
 * 0.15 s ahead to cancel the servo lag.
 */
function camSteps(): { duration: number; value: number }[] {
  const LIM = 0.6, NS = 5, LEAD = 0.15, dt = 0.5 / NS;
  const sOf = (q: number) => Math.atan((0.072 + q) / 0.55) / (LIM / 2) - 1;
  const prof = (t: number) => {
    const ph = ((t % 2) + 2) % 2;
    return 0.2 * Math.min(Math.min(1, Math.max(0, ph / 0.5)), 1 - Math.min(1, Math.max(0, (ph - 1) / 0.5)));
  };
  const steps: { duration: number; value: number }[] = [];
  for (let i = 0; i < NS; i++) steps.push({ duration: dt, value: sOf(prof(i * dt + dt / 2 + LEAD)) });
  steps.push({ duration: 0.5, value: sOf(0.2) });
  for (let i = 0; i < NS; i++) steps.push({ duration: dt, value: sOf(prof(1 + i * dt + dt / 2 + LEAD)) });
  steps.push({ duration: 0.5, value: sOf(-0.01) });
  return steps;
}
const camRef = machine(camProfile, 'cam-ref', [
  { id: 'lever', kind: 'beam', density: 40, friction: 0.3, restitution: 0.02, layer: 0, x: -0.2, y: 0.45, angle: 0, length: 0.7, thickness: 0.05 },
], [
  { id: 'j', kind: 'revolute', a: { mount: 'rocker' }, b: { part: 'lever' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.35, y: 0 },
    limits: [0, 0.6], motor: { mode: 'position', maxTorque: 60, maxSpeed: 12, controller: 'seq' } },
], [{ id: 'seq', kind: 'sequence', loop: true, steps: camSteps() }]);

/**
 * Soft guided isolator: a heavy base plate on the table, a light deck on a vertical slider (post welded to the base,
 * placed beside the instrument's footprint) with k = 70 N/m and c = 8 N·s/m — natural frequency ≈ 0.7 Hz.
 */
const isoRef = machine(isolation, 'isolation-ref', [
  { id: 'base', kind: 'plate', ...MAT, density: 200, friction: 0.8, x: 0, y: 0.66, angle: 0, width: 1.2, height: 0.06 },
  { id: 'post', kind: 'beam', ...MAT, density: 40, friction: 0.8, x: 0.4, y: 1.11, angle: Math.PI / 2, length: 0.9, thickness: 0.04 },
  { id: 'deck', kind: 'plate', ...MAT, density: 20, friction: 0.8, x: 0, y: 1.57, angle: 0, width: 0.9, height: 0.05 },
], [
  { id: 'fix', kind: 'weld', a: { part: 'base' }, b: { part: 'post' }, anchorA: { x: 0.4, y: 0 }, anchorB: { x: -0.45, y: 0 } },
  { id: 'guide', kind: 'prismatic', a: { part: 'post' }, b: { part: 'deck' }, anchorA: { x: 0.44, y: 0 }, anchorB: { x: 0.4, y: -0.02 },
    axis: { x: 1, y: 0 }, limits: [-0.7, 0.05], stiffness: 70, damping: 8 },
], []);

/**
 * Flywheel feed cart: two driven 0.25 m wheels (velocity servo at 0.6 m/s surface speed) push the trolley through a
 * pusher plate. Each wheel carries two 7.5 kg weights welded 0.18 m off-centre (balanced pair): the extra wheel
 * inertia stiffens the speed servo (its gain scales with the effective inertia), so the 60 N brake pulses dent the
 * speed by < 0.03 m/s.
 */
function speedRef(): Genome {
  const R = 0.25, wy = R + 0.025, d = R - 0.07, wr = 0.04, wd = 7.5 / (Math.PI * wr * wr);
  const parts: PartGene[] = [
    { id: 'ch', kind: 'plate', ...MAT, density: 40, friction: 0.5, x: 0.6, y: wy, angle: 0, width: 1.8, height: 0.08 },
    { id: 'push', kind: 'plate', ...MAT, density: 40, friction: 0.5, x: 1.6, y: 0.55, angle: 0, width: 0.24, height: 0.6 },
  ];
  const joints: JointGene[] = [{ id: 'fix', kind: 'weld', a: { part: 'ch' }, b: { part: 'push' }, anchorA: { x: 0.89, y: 0 }, anchorB: { x: -0.11, y: wy - 0.55 } }];
  [0, 1.2].forEach((x, i) => {
    parts.push({ id: `w${i}`, kind: 'wheel', ...MAT, density: 40, friction: 1, layer: 1, x, y: wy, angle: 0, radius: R });
    joints.push({ id: `a${i}`, kind: 'revolute', a: { part: 'ch' }, b: { part: `w${i}` }, anchorA: { x: x - 0.6, y: 0 }, anchorB: { x: 0, y: 0 },
      motor: { mode: 'velocity', maxTorque: 80, maxSpeed: 0.6 / R, controller: 'go' } });
    for (const sg of [-1, 1]) {
      parts.push({ id: `m${i}${sg}`, kind: 'weight', ...MAT, density: wd, layer: 1, x: x + sg * d, y: wy, angle: 0, radius: wr });
      joints.push({ id: `f${i}${sg}`, kind: 'weld', a: { part: `w${i}` }, b: { part: `m${i}${sg}` }, anchorA: { x: sg * d, y: 0 }, anchorB: { x: 0, y: 0 } });
    }
  });
  return machine(speed, 'speed-ref', parts, joints, [{ id: 'go', kind: 'constant', value: -1 }]);
}

/**
 * Actively levelled table: a heavy base plate stands on the deck, a post carries a table on a velocity-servo pivot,
 * and a neuron reading the table's own tilt sensor (six inputs of weight −5, i.e. a proportional loop of ≈ 57 1/s)
 * commands the pivot speed. The tray dropped on the table stays level to a few milliradians.
 */
const gimbalRef = machine(gimbal, 'gimbal-ref', [
  { id: 'base', kind: 'plate', ...MAT, density: 80, friction: 1, x: 0, y: 0.6, angle: 0, width: 1.6, height: 0.06 },
  { id: 'post', kind: 'beam', ...MAT, x: 0, y: 0.78, angle: Math.PI / 2, length: 0.3, thickness: 0.06 },
  { id: 'table', kind: 'plate', ...MAT, density: 40, friction: 1, layer: 1, x: 0, y: 0.95, angle: 0, width: 0.9, height: 0.04 },
], [
  { id: 'fix', kind: 'weld', a: { part: 'base' }, b: { part: 'post' }, anchorA: { x: 0, y: 0.03 }, anchorB: { x: -0.15, y: 0 } },
  { id: 'tilt', kind: 'revolute', a: { part: 'post' }, b: { part: 'table' }, anchorA: { x: 0.15, y: 0 }, anchorB: { x: 0, y: -0.02 }, limits: [-0.5, 0.5],
    motor: { mode: 'velocity', maxTorque: 60, maxSpeed: 6, controller: 'level' } },
], [{ id: 'level', kind: 'neuron', bias: 0, inputs: Array.from({ length: 6 }, () => ({ sensor: 'tt', weight: -5 })) }],
[{ id: 'tt', kind: 'tilt', part: 'table' }]);

/**
 * Index turret: a crank on the upper bracket turns once per 1.5 s and its tip kicks one peg ~50° per turn (past the
 * half-way point); a gravity-loaded, frictionless detent pad (a lever from the base mount, damped by a spring-damper
 * to the drive shaft) presses on the two pegs on the left and snaps / holds the turret exactly on the next station.
 * The pad is pre-tilted 0.04 rad so it stands vertical once it rests on the pegs. A one-shot sequence starts the crank
 * after 0.7 s and stops it after eight kicks.
 */
function indexingRef(): Genome {
  const B = { x: 0.3, y: 0.2 }, U = { x: 0.7, y: 1.45 }, D = { x: 0.55, y: 0.8 };
  const PX = 0.74, R = 0.41, A0 = Math.PI;
  const lx = PX - 0.03 - B.x, ly = 0.8 - B.y, L = Math.hypot(lx, ly);
  const tip = { x: U.x + R * Math.cos(A0), y: U.y + R * Math.sin(A0) };
  return machine(indexing, 'indexing-ref', [
    { id: 'lever', kind: 'beam', ...MAT, density: 20, x: B.x + lx / 2, y: B.y + ly / 2, angle: Math.atan2(ly, lx), length: L, thickness: 0.04 },
    { id: 'pad', kind: 'plate', ...MAT, density: 120, friction: 0, restitution: 0, x: PX, y: 0.8, angle: 0.04, width: 0.03, height: 0.7 },
    { id: 'crank', kind: 'beam', ...MAT, density: 40, layer: 1, x: (U.x + tip.x) / 2, y: (U.y + tip.y) / 2, angle: A0, length: R, thickness: 0.04 },
    { id: 'tip', kind: 'weight', ...MAT, density: 300, friction: 0.3, restitution: 0, layer: 1, x: tip.x, y: tip.y, angle: 0, radius: 0.04 },
  ], [
    { id: 'pivot', kind: 'revolute', a: { mount: 'base' }, b: { part: 'lever' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -L / 2, y: 0 } },
    { id: 'pad-fix', kind: 'weld', a: { part: 'lever' }, b: { part: 'pad' }, anchorA: { x: L / 2, y: 0 }, anchorB: { x: -0.03, y: 0 } },
    { id: 'crank-axle', kind: 'revolute', a: { mount: 'upper' }, b: { part: 'crank' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -R / 2, y: 0 },
      motor: { mode: 'velocity', maxTorque: 60, maxSpeed: 8, controller: 'turns' } },
    { id: 'tip-fix', kind: 'weld', a: { part: 'crank' }, b: { part: 'tip' }, anchorA: { x: R / 2, y: 0 }, anchorB: { x: 0, y: 0 } },
    { id: 'damper', kind: 'spring', a: { mount: 'drive' }, b: { part: 'pad' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.015, y: 0 },
      restLength: PX - 0.015 - D.x, stiffness: 1, damping: 20 },
  ], [{ id: 'turns', kind: 'sequence', loop: false, steps: [
    { duration: 0.7, value: 0 }, { duration: 10, value: 0.5236 }, { duration: 1.9, value: 0.5236 }, { duration: 5, value: 0 }] }]);
}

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

  it('prec-sync: a free idler wheel resting on both rims keeps B in phase (solved)', () => {
    const r = check(sync, syncRef);
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.95);
  }, 60_000);

  it('prec-hold-orientation: a sequenced servo lever tracks the 0 / 0.7 / 0.2 rad schedule (solved)', () => {
    const r = check(holdAngle, holdRef);
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.85);
  }, 60_000);

  it('prec-cam-profile: a sequenced rocker lever reproduces the rise–dwell–return–dwell law (solved)', () => {
    const r = check(camProfile, camRef);
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.85);
  }, 60_000);

  it('prec-vibration-isolation: a soft guided spring deck isolates the instrument (solved)', () => {
    const r = check(isolation, isoRef);
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.85);
  }, 60_000);
  it('prec-constant-speed: a flywheel-stiffened feed cart holds 0.6 m/s through the brake pulses (solved)', () => {
    const r = check(speed, speedRef());
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.95);
  }, 60_000);

  it('prec-level-platform: a tilt-sensor levelling loop keeps the tray level on the rocking deck (solved)', () => {
    const r = check(gimbal, gimbalRef);
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 60_000);

  it('prec-indexing: a once-per-turn kicker crank plus a damped gravity detent steps the turret on schedule (solved)', () => {
    const r = check(indexing, indexingRef());
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.85);
  }, 60_000);
});
