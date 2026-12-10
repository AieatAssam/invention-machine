import type { ChallengeSpec, Expr } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, abs, and, contactForce, fractionWhere, ge, gt, iff, lt, machineOutside, max, maxOver, meanOver, min, rms, sub, time,
} from '../automation/kit';

const F: Expr = contactForce('machine', 'object:anvil');
const staircase = (a: number, b: number, c: number): Expr => iff(lt(time, 4), a, iff(lt(time, 8), b, c));
/** Force setpoint: 60 N, then 140 N, then 100 N. */
const TARGET = staircase(60, 140, 100);
const ERR: Expr = abs(sub(F, TARGET));
const IN_BAND: Expr = lt(ERR, 8);

/**
 * Force control. A press must hold a contact force on a load-cell anvil
 * following a staircase (60 → 140 → 100 N). Whatever simply rests on the
 * anvil gives one constant force, so it can match at most one step; the
 * coarse/fine RMS pair and the in-band fraction reward real force control
 * (a lever with a torque-scheduled motor, a spring preload with an actuator,
 * or a contact-force-sensing loop). Impacts above 400 N are penalised.
 */
export const pressForce: ChallengeSpec = {
  formatVersion: 1,
  id: 'prec-contact-force',
  title: 'Force-Controlled Press',
  summary: 'Press on a load cell and follow a 60 → 140 → 100 N force staircase to within ±8 N.',
  description:
    'A steel anvil on the right is a load cell: it measures the total contact force your machine applies to it. Follow the force schedule ' +
    '60 N for t < 4 s, 140 N for 4–8 s, 100 N for 8–12 s. Your machine is built in the bay to the left (a pivot bracket overhangs the anvil). ' +
    'Weight alone gives a constant force, so you need an actuator whose push you can schedule. Note that a stalled servo always ends up at its ' +
    'torque limit, so the push must go through compliance: a position servo that winds up a torsional spring (series-elastic actuator), a sliding ' +
    'counterweight on a lever, or a closed loop on a joint-angle sensor across a spring. Scoring: coarse RMS force error (105 → 10 N), fine RMS error ' +
    '(35 → 2 N) and the fraction of time within ±8 N of the setpoint. A small shaping term rewards the fraction of time the press touches the anvil at all. Hammering is penalised: each newton of peak force above 400 N costs 0.0002 (capped at 0.2). ' +
    'Solved when the RMS error is below 10 N and the force is in band at least 70 % of the time.',
  category: 'precision',
  tags: ['force-control', 'contact', 'lever', 'setpoint-tracking', 'sensors'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'A blue steel anvil with a digital force readout; a dashed staircase plot of the force target above it.',
    camera: { center: { x: 0.6, y: 0.8 }, width: 4 },
    accent: '#2c3e50',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 4, y: 4 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, steel: { ...MAT.steel, friction: 0.7, restitution: 0.02 } },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 7, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'ground' },
  ],
  objects: [
    { id: 'anvil', label: 'Load-cell anvil', body: 'static', material: 'steel', shapes: [{ type: 'box', width: 0.4, height: 0.5 }], pose: { x: 1.35, y: 0.25, angle: 0 } },
  ],
  joints: [],
  regions: [],
  mounts: [
    { id: 'base', label: 'Base', on: 'ground', position: { x: 0.2, y: 0.3 }, capacity: 2 },
    { id: 'press-pivot', label: 'Press pivot bracket', on: 'ground', position: { x: 1.0, y: 0.9 }, capacity: 2 },
    { id: 'upper', label: 'Upper bracket', on: 'ground', position: { x: 0.6, y: 1.5 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 0.4, y: 0.8, angle: 0 },
    envelope: { min: { x: -0.6, y: 0.05 }, max: { x: 1.12, y: 1.7 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight', 'cam'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 30, maxMotors: 2, maxMotorTorque: 80, maxMotorSpeed: 4, maxPower: 200, maxSprings: 4 },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[anvil].pose.y', distribution: { type: 'uniform', min: -0.04, max: 0.04 }, relative: true },
      { path: 'objects[anvil].pose.x', distribution: { type: 'uniform', min: -0.05, max: 0.05 }, relative: true },
    ],
  },
  metrics: {
    force: { label: 'Contact force on the anvil', unit: 'N', expr: F },
    target: { label: 'Force setpoint', unit: 'N', expr: TARGET },
    rmsError: { label: 'RMS force error', unit: 'N', expr: rms(ERR) },
    inBand: { label: 'Fraction within ±8 N', expr: fractionWhere(IN_BAND) },
    peak: { label: 'Peak force', unit: 'N', expr: maxOver(F) },
    meanForce: { label: 'Mean force', unit: 'N', expr: meanOver(F) },
  },
  objectives: [
    { id: 'coarse', label: 'RMS force error (coarse)', unit: 'N', goal: 'minimize', weight: 1, expr: rms(ERR), normalize: { worst: 105, best: 10 } },
    { id: 'fine', label: 'RMS force error (fine)', unit: 'N', goal: 'minimize', weight: 2, expr: rms(min(ERR, 35)), normalize: { worst: 35, best: 2 } },
    { id: 'band', label: 'Fraction within ±8 N', goal: 'maximize', weight: 2, expr: fractionWhere(IN_BAND), normalize: { worst: 0.34, best: 0.9 } },
    { id: 'contact', label: 'Fraction of time pressing (> 5 N)', goal: 'maximize', weight: 0.3, expr: fractionWhere(gt(F, 5)), normalize: { worst: 0, best: 0.95 } },
  ],
  success: and(lt(rms(ERR), 10), ge(fractionWhere(IN_BAND), 0.7)),
  penalties: [{ id: 'hammering', label: 'Peak force above 400 N (per N)', weight: 0.0002, expr: min(max(0, sub(maxOver(F), 400)), 1000) }],
  disqualify: [{ id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-2.5, -1, 3.5, 3.5) }],
  difficultyLevels: [
    { id: 'fine-band', label: 'Tight band (±3 N)', patch: { success: { op: 'and', args: [lt(rms(ERR), 4), ge(fractionWhere(lt(ERR, 3)), 0.7)] } } },
  ],
  reference: {
    baselineFitness: 0.0,
    targetFitness: 0.95,
    notes:
      'Lab (GA pop 32, seed 1, 20 gens): 0.000 -> 0.420 (a motorised slider leaning on the anvil, in band 45 % of the time). Coarse RMS now normalises to 10 N (was 35 N, which a static ~100 N prop saturated). A stalled servo always ends at its torque limit, so the solution is series-elastic: the hand-built reference in reference.test.ts (position servo winding a 80 N·m/rad torsional spring, 3-step sequence) is solved at 0.95.',
  },
};
