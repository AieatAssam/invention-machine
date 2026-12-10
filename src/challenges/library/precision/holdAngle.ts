import type { ChallengeSpec, Expr } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, abs, and, between, fractionWhere, ge, iff, or, jointPos, meanOver, clamp, lt, machineOutside, maxOver, min, rms, sub, time,
} from '../automation/kit';

const Q: Expr = jointPos('vane-axle');
/** Setpoint schedule: level, then 0.7 rad up, then 0.2 rad. No single static prop fits all three. */
const SP: Expr = iff(lt(time, 4), 0, iff(lt(time, 8), 0.7, 0.2));
const ERR: Expr = min(abs(sub(Q, SP)), 1.5);
const WITHIN: Expr = lt(ERR, 0.03);
/** The second after each setpoint step (and after the start) is transition time: no machine can jump the vane 0.7 rad instantly. */
const TRANSIENT: Expr = or(lt(time, 1), between(time, 4, 5), between(time, 8, 9));
/** Steady-state error: the tracking error outside the transition windows (gusts included). */
const SETTLED_ERR: Expr = iff(TRANSIENT, 0, ERR);

const gusts = (down: number, up: number) => [
  { at: 2.5, type: 'force' as const, target: 'vane', force: { x: 0, y: -down }, duration: 0.4 },
  { at: 6.5, type: 'force' as const, target: 'vane', force: { x: 0, y: up }, duration: 0.3 },
  { at: 10.5, type: 'force' as const, target: 'vane', force: { x: 0, y: -down }, duration: 0.4 },
];

/**
 * Hold an angle against gravity and disturbances. A heavy, off-centre vane
 * hangs on a pivot and, unsupported, drops to its stop at −1.2 rad. The machine
 * below it must set it level, then raise it to 0.7 rad, then lower it to
 * 0.2 rad on a fixed schedule, rejecting three gust forces along the way.
 * Two RMS ranges (coarse, fine) give a gradient from "props it somewhere"
 * to sub-degree tracking; the schedule means a static prop cannot score well.
 */
export const holdAngle: ChallengeSpec = {
  formatVersion: 1,
  id: 'prec-hold-orientation',
  title: 'Hold the Vane',
  summary: 'Set a heavy pivoted vane to three angles on schedule and hold each within 0.03 rad through gusts.',
  description:
    'A 2.5 kg vane hangs on a pivot 1.3 m above the floor; it starts level and, unsupported, drops onto your machine (or its stop at −1.2 rad). Your machine, built underneath it, must hold it LEVEL ' +
    '(0 rad) for t < 4 s, at +0.7 rad for 4–8 s and at +0.2 rad for 8–12 s. Gust forces press the vane down at 2.5 s and 10.5 s and lift it at 6.5 s. ' +
    'Push it, prop it, crank it: the machine has no grip on the vane, only contact. Scoring: coarse RMS angle error (from 1.4 rad, the vane left on its stop, down to 0.2), fine RMS ' +
    'error (0.3 rad down to 0.01) and the fraction of time within ±0.03 rad of the current setpoint. Angle sensors allow closed-loop control. ' +
    'Solved when the steady-state RMS error (excluding the first second after the start and after each setpoint step) is below 0.05 rad and the vane is within ±0.03 rad at least 75 % of the time.',
  category: 'precision',
  tags: ['orientation', 'setpoint-tracking', 'disturbance-rejection', 'closed-loop', 'lever'],
  difficulty: 4,
  ...AUTHOR,
  visual: {
    description: 'A long red vane on a pivot post, with ghost lines at the three setpoint angles; the machine works underneath.',
    camera: { center: { x: 0.6, y: 1.1 }, width: 4 },
    accent: '#e74c3c',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 5, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, steel: MAT.steel, vane: { friction: 0.7, restitution: 0.05, density: 800, color: '#e74c3c' } },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 8, height: 1 }, pose: { x: 1, y: -0.5, angle: 0 }, material: 'ground' },
  ],
  objects: [
    {
      id: 'vane', label: 'Vane (2.5 kg)', body: 'dynamic', material: 'vane', mass: 2.5,
      shapes: [{ type: 'box', width: 1.0, height: 0.06, offset: { x: 0.5, y: 0, angle: 0 } }, { type: 'circle', radius: 0.06 }],
      pose: { x: 0.1, y: 1.3, angle: 0 },
    },
  ],
  joints: [
    { id: 'vane-axle', kind: 'revolute', a: 'ground', b: 'vane', anchorA: { x: 0.1, y: 1.3 }, anchorB: { x: 0, y: 0 }, limits: [-1.2, 1.4], load: { coulomb: 0.3, viscous: 0.2 } },
  ],
  regions: [],
  mounts: [
    { id: 'base-left', label: 'Base (left)', on: 'ground', position: { x: -0.2, y: 0.3 }, capacity: 2 },
    { id: 'lever-pivot', label: 'Lever pivot under the vane', on: 'ground', position: { x: 0.55, y: 0.9 }, capacity: 2 },
    { id: 'base-right', label: 'Base (right)', on: 'ground', position: { x: 1.2, y: 0.3 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 0.6, y: 0.6, angle: 0 },
    envelope: { min: { x: -0.5, y: 0.05 }, max: { x: 1.7, y: 1.2 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight', 'cam'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 30, maxMotors: 2, maxMotorTorque: 80, maxMotorSpeed: 4, maxPower: 200, maxSprings: 4 },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 1.0 },
  events: gusts(40, 25),
  variations: {
    count: 4,
    params: [
      { path: 'objects[vane].mass', distribution: { type: 'uniform', min: 1.8, max: 4 } },
      { path: 'joints[vane-axle].load.coulomb', distribution: { type: 'uniform', min: 0.1, max: 1.0 } },
    ],
  },
  metrics: {
    angle: { label: 'Vane angle', unit: 'rad', expr: Q },
    error: { label: 'Angle error', unit: 'rad', expr: ERR },
    rmsError: { label: 'RMS angle error', unit: 'rad', expr: rms(ERR) },
    settledRms: { label: 'RMS steady-state error (transitions excluded)', unit: 'rad', expr: rms(SETTLED_ERR) },
    within: { label: 'Fraction within ±0.03 rad', expr: fractionWhere(WITHIN) },
    peakError: { label: 'Peak error after 1 s', unit: 'rad', expr: maxOver(iff(lt(time, 1), 0, ERR)) },
  },
  objectives: [
    { id: 'coarse', label: 'RMS angle error (coarse)', unit: 'rad', goal: 'minimize', weight: 1, expr: rms(ERR), normalize: { worst: 1.4, best: 0.2 } },
    { id: 'fine', label: 'RMS angle error (fine)', unit: 'rad', goal: 'minimize', weight: 2, expr: rms(min(ERR, 0.3)), normalize: { worst: 0.3, best: 0.01 } },
    { id: 'within', label: 'Fraction within ±0.03 rad', goal: 'maximize', weight: 2, expr: fractionWhere(WITHIN), normalize: { worst: 0.34, best: 0.9 } },
    { id: 'lift', label: 'Mean vane angle (clamped to the setpoint range)', unit: 'rad', goal: 'maximize', weight: 0.5, expr: meanOver(clamp(Q, -1.2, 0.7)), normalize: { worst: -1.2, best: 0.3 } },
  ],
  success: and(lt(rms(SETTLED_ERR), 0.05), ge(fractionWhere(WITHIN), 0.75)),
  penalties: [],
  disqualify: [{ id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-2.5, -1, 4.5, 4.5) }],
  difficultyLevels: [
    { id: 'gusty', label: 'Strong gusts (100 N down, 60 N up)', patch: { events: gusts(100, 60) } },
  ],
  reference: {
    baselineFitness: 0.13,
    targetFitness: 0.278,
    notes:
      'Lab (nominal): the vane drops onto whatever is built underneath, so any prop gives coarse credit; a static prop can match at most one of the three setpoints (probes score at most 0.12). 10 gens x 24 reached 0.255; 30 gens x 40 reached 0.278 with a motorised linkage that props the vane just below level. Following the 0 / 0.7 / 0.2 rad schedule needs a position-mode lever under the vane with a sequence controller, or an angle-sensor loop.',
  },
};
