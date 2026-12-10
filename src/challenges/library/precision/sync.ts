import type { ChallengeSpec, Expr } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, abs, add, and, delta, fractionWhere, ge, gt, jointPos, lt, machineOutside, max, min, mul, omega, rms, sub, time,
} from '../automation/kit';

/** Wheel rotations since scoring began (running delta): whatever happens while the machine settles onto the rims does not count. */
const QA: Expr = delta(jointPos('axle-a'));
const QB: Expr = delta(jointPos('axle-b'));
/** How far wheel A lags behind a conservative 1.5 rad/s stall line (penalises locking or overloading the driver). */
const STALL: Expr = max(0, sub(mul(time, 1.5), abs(QA)));
/** Phase error between the wheels, either direction of rotation, plus the stall deficit. */
const ERR: Expr = add(min(abs(sub(QA, QB)), abs(add(QA, QB))), STALL);
const SPEED_ERR: Expr = abs(sub(abs(omega('object:wheel-a')), abs(omega('object:wheel-b'))));
/** Speeds match while A is actually turning (two jammed wheels "match" at zero speed — that earns nothing). */
/** How far B was actually driven, capped by how far A turned (jamming both wheels earns nothing here). */
const TURN_B: Expr = min(abs(QB), abs(QA));
const SPEED_MATCH: Expr = and(lt(SPEED_ERR, 0.1), gt(abs(omega('object:wheel-a')), 0.3));

const wheel = (id: string, label: string, x: number, color: string) => ({
  id, label, body: 'dynamic' as const, material: color, mass: 5,
  shapes: [{ type: 'circle' as const, radius: 0.3 }, { type: 'box' as const, width: 0.04, height: 0.5, offset: { x: 0, y: 0, angle: 0 } }],
  pose: { x, y: 0.9, angle: 0 },
});
const driveA = (speed: number, onTime: number, offTime: number) => ({
  id: 'axle-a', kind: 'revolute' as const, a: 'ground', b: 'wheel-a', anchorA: { x: 0, y: 0.9 }, anchorB: { x: 0, y: 0 },
  drive: { speed, maxTorque: 25, onTime, offTime }, load: { coulomb: 0.3, viscous: 0.1 },
});
const axleB = (coulomb: number) => ({
  id: 'axle-b', kind: 'revolute' as const, a: 'ground', b: 'wheel-b', anchorA: { x: 1.6, y: 0.9 }, anchorB: { x: 0, y: 0 }, load: { coulomb, viscous: 0.3 },
});

/**
 * Synchronisation. Wheel A is driven in bursts (3 rad/s for 2 s, then
 * coasting for 1 s); wheel B carries a friction load. The machine has no grip
 * on either shaft — only contact — so it must transmit motion (an idler wheel,
 * a friction train, a rocking coupler) without slip so that B stays in phase
 * with A. Locking or overloading wheel A does not pay: the stall term adds
 * any shortfall of A below a 1.5 rad/s average to the phase error.
 */
export const sync: ChallengeSpec = {
  formatVersion: 1,
  id: 'prec-sync',
  title: 'Synchronised Wheels',
  summary: 'Make a loaded wheel follow a bursty driven wheel in exact phase, using only contact to couple them.',
  description:
    'Wheel A (left) is driven in bursts: 3 rad/s for 2 s, then it coasts for 1 s, repeatedly. Wheel B (right, 1.6 m away) carries a 1.5 N·m ' +
    'friction load. Build a coupling above them (the build zone starts just above the wheel tops) so that B turns exactly with A: an idler wheel pressed against both rims, a chain of ' +
    'friction rollers or any other contact drive. Either direction of B counts. Phase is measured from the start of the scored run, so ' +
    'settling onto the rims is free. Scoring: coarse RMS phase error (20 → 0.5 rad), fine RMS phase ' +
    'error (0.5 → 0.02 rad) and the fraction of time the two wheel speeds match within 0.1 rad/s while A turns (> 0.3 rad/s), plus a shaping term for how far B is driven (capped by how far A turned). Wheel A must keep turning: any shortfall below an ' +
    'average of 1.5 rad/s is added to the phase error, so braking A does not help. Solved when the RMS phase error is below 0.08 rad and the speeds ' +
    'match at least 80 % of the time.',
  category: 'precision',
  tags: ['synchronisation', 'friction-drive', 'idler', 'slip', 'transmission'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'Two spoked wheels on ground axles 1.6 m apart, A in orange, B in teal, with index marks to compare their phase.',
    camera: { center: { x: 0.8, y: 1.3 }, width: 4 },
    accent: '#d35400',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 4.5, y: 4.5 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: MAT.ground,
    orange: { friction: 0.9, restitution: 0.05, density: 1000, color: '#d35400' },
    teal: { friction: 0.9, restitution: 0.05, density: 1000, color: '#16a085' },
  },
  terrain: [{ id: 'floor', shape: { type: 'box', width: 7, height: 1 }, pose: { x: 0.8, y: -0.5, angle: 0 }, material: 'ground' }],
  objects: [wheel('wheel-a', 'Driven wheel A', 0, 'orange'), wheel('wheel-b', 'Loaded wheel B', 1.6, 'teal')],
  joints: [driveA(3, 2, 1), axleB(1.5)],
  regions: [],
  mounts: [
    { id: 'arm', label: 'Idler-arm bracket (above the gap)', on: 'ground', position: { x: 0.8, y: 2.0 }, capacity: 2 },
    { id: 'left', label: 'Left bracket', on: 'ground', position: { x: -0.1, y: 1.6 }, capacity: 2 },
    { id: 'right', label: 'Right bracket', on: 'ground', position: { x: 1.7, y: 1.6 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 0.8, y: 1.8, angle: 0 },
    envelope: { min: { x: -0.4, y: 1.23 }, max: { x: 2.0, y: 2.6 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 25, maxMotors: 1, maxMotorTorque: 30, maxMotorSpeed: 6, maxPower: 100, maxSprings: 4 },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'joints[axle-b].load.coulomb', distribution: { type: 'uniform', min: 0.8, max: 2.5 } },
      { path: 'objects[wheel-b].mass', distribution: { type: 'uniform', min: 3, max: 8 } },
    ],
  },
  metrics: {
    angleA: { label: 'Wheel A rotation', unit: 'rad', expr: QA },
    angleB: { label: 'Wheel B rotation', unit: 'rad', expr: QB },
    phaseError: { label: 'Phase error (incl. stall)', unit: 'rad', expr: ERR },
    rmsError: { label: 'RMS phase error', unit: 'rad', expr: rms(ERR) },
    speedMatch: { label: 'Fraction of time speeds match', expr: fractionWhere(SPEED_MATCH) },
    transmitted: { label: 'Rotation transmitted to B (capped by A)', unit: 'rad', expr: TURN_B },
    stall: { label: 'Wheel A stall deficit (final)', unit: 'rad', expr: STALL },
  },
  objectives: [
    { id: 'coarse', label: 'RMS phase error (coarse)', unit: 'rad', goal: 'minimize', weight: 1, expr: rms(ERR), normalize: { worst: 20, best: 0.5 } },
    { id: 'fine', label: 'RMS phase error (fine)', unit: 'rad', goal: 'minimize', weight: 2, expr: rms(min(ERR, 0.5)), normalize: { worst: 0.5, best: 0.02 } },
    { id: 'speed', label: 'Fraction of time speeds match (±0.1 rad/s)', goal: 'maximize', weight: 1, expr: fractionWhere(SPEED_MATCH), normalize: { worst: 0.1, best: 0.9 } },
    { id: 'drive', label: 'Rotation transmitted to B (capped by A)', unit: 'rad', goal: 'maximize', weight: 1, expr: TURN_B, normalize: { worst: 0, best: 25 } },
  ],
  success: and(lt(rms(ERR), 0.08), ge(fractionWhere(SPEED_MATCH), 0.8)),
  penalties: [],
  disqualify: [{ id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-2.5, -1, 3.5, 3.5) }],
  difficultyLevels: [
    { id: 'jerky', label: 'Jerky driver (5 rad/s bursts of 1 s)', patch: { joints: [driveA(5, 1, 1), axleB(1.5)] } },
  ],
  reference: {
    baselineFitness: 0.1,
    targetFitness: 1.0,
    notes:
      "Lab (GA pop 32, seed 1, 20 gens): 0.101 -> 0.218 (motorised linkages that drag B with slip). Fixed: phase is measured from the start of scoring (settling onto the rims was a permanent offset), the speed-match term only counts while A turns (two jammed wheels used to score 0.42) and a 'drive' term rewards rotation transmitted to B. Hand-built reference (reference.test.ts): one free 0.52 m idler wheel dropped into the valley, solved at 1.0.",
  },
};
