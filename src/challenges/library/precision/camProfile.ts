import type { ChallengeSpec, Expr } from '../../../core';
import {
  ALL_JOINTS, AUTHOR, MAT, OPEN_LOOP, abs, clamp, fractionWhere, ge, jointPos, lt, machineOutside, maxOver, min, mod, mul, and, rms, sub,
  time, minOver, measure,
} from '../automation/kit';

const LIFT = 0.2; // m
const PERIOD = 2; // s
/** Rise–dwell–return–dwell profile: rise 0.5 s, dwell high 0.5 s, return 0.5 s, dwell low 0.5 s. */
const profile = (lift: number, period: number): Expr => {
  const ph = mod(time, period); // 0..period
  const q = period / 4;
  const rise = clamp(mul(ph, 1 / q), 0, 1);
  const ret = sub(1, clamp(mul(sub(ph, 2 * q), 1 / q), 0, 1));
  return mul(lift, min(rise, ret));
};
const TARGET = profile(LIFT, PERIOD);
const Q = jointPos('follower-guide');
const ERR: Expr = abs(sub(Q, TARGET));

/**
 * Motion generation: a spring-returned follower must reproduce a timed
 * rise–dwell–return–dwell profile (classic cam synthesis). Timed tracking
 * error compares the follower lift with the profile at every step, so
 * matching only the shape or only the amplitude is not enough.
 */
export const camProfile: ChallengeSpec = {
  formatVersion: 1,
  id: 'prec-cam-profile',
  title: 'Rise–Dwell–Return',
  summary: 'Drive a spring-loaded follower through a precise rise–dwell–return–dwell lift profile, 0.2 m, every 2 s.',
  description:
    'A 1 kg follower slides in a vertical guide, pulled down by a 150 N/m return spring and gravity. Push it from below so that its lift ' +
    'follows the specified motion law exactly: rise 0.2 m in 0.5 s, dwell 0.5 s at the top, return in 0.5 s, dwell 0.5 s at the bottom — ' +
    'repeating every 2 s from the start of the run (t = 0). A cam with the right profile on a constant-speed shaft is the textbook ' +
    'answer, but linkages and timed actuators are allowed. Scoring: RMS lift error against the profile over the run (main), the fraction ' +
    'of time within ±1 cm, the achieved stroke (must reach the full 0.2 m), and a small shaping term for reaching up to the follower foot. Solved when the RMS error is below 1.5 cm ' +
    'and the lift is within ±1 cm 60 % of the time (the "precise" level asks for 1.2 cm and 80 %).',
  category: 'precision',
  tags: ['cam', 'motion-law', 'follower', 'synthesis', 'timing'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'A vertical guide with a steel follower rod; a faint ghost rod shows the target lift moving up, pausing and down.',
    camera: { center: { x: 0, y: 0.8 }, width: 4 },
    accent: '#16a085',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 3, y: 4 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, steel: MAT.steel },
  terrain: [{ id: 'floor', shape: { type: 'box', width: 6, height: 1 }, pose: { x: 0, y: -0.5, angle: 0 }, material: 'ground' }],
  objects: [
    { id: 'follower', label: 'Follower (1 kg)', body: 'dynamic', material: 'steel', mass: 1, shapes: [{ type: 'box', width: 0.12, height: 0.5 }, { type: 'circle', radius: 0.06, offset: { x: 0, y: -0.25 } }], pose: { x: 0, y: 0.85, angle: 0 } },
  ],
  joints: [
    {
      id: 'follower-guide', kind: 'prismatic', a: 'ground', b: 'follower', anchorA: { x: 0, y: 0.85 }, anchorB: { x: 0, y: 0 }, axis: { x: 0, y: 1 },
      limits: [0, 0.35], stiffness: 150, rest: 0, damping: 2,
    },
  ],
  regions: [],
  mounts: [
    { id: 'camshaft', label: 'Camshaft bearing', on: 'ground', position: { x: 0.25, y: 0.3 }, capacity: 2 },
    { id: 'rocker', label: 'Rocker pivot', on: 'ground', position: { x: -0.55, y: 0.45 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 0, y: 0.3, angle: 0 },
    envelope: { min: { x: -0.9, y: 0.02 }, max: { x: 0.9, y: 0.52 } },
    allowedParts: ['beam', 'plate', 'wheel', 'cam', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: OPEN_LOOP,
    allowMotors: true,
    allowSensors: false,
    allowGears: false,
    limits: { maxParts: 8, maxJoints: 12, maxMass: 25, maxMotors: 2, maxMotorTorque: 60, maxMotorSpeed: 12, maxPower: 200, maxSprings: 3 },
  },
  simulation: { duration: 10, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 3,
    params: [
      { path: 'objects[follower].mass', distribution: { type: 'uniform', min: 0.7, max: 1.6 } },
      { path: 'joints[follower-guide].stiffness', distribution: { type: 'uniform', min: 100, max: 220 } },
    ],
  },
  metrics: {
    lift: { label: 'Follower lift (end)', unit: 'm', expr: Q },
    rmsErr: { label: 'RMS lift error', unit: 'm', expr: rms(ERR) },
    within: { label: 'Fraction within ±1 cm', expr: fractionWhere(lt(ERR, 0.01)) },
    maxLift: { label: 'Maximum lift', unit: 'm', expr: maxOver(Q) },
  },
  objectives: [
    { id: 'rms', label: 'RMS lift error', unit: 'm', goal: 'minimize', weight: 3, expr: rms(ERR), normalize: { worst: 0.13, best: 0.005 } },
    { id: 'within', label: 'Fraction of time within ±1 cm', goal: 'maximize', weight: 1, expr: fractionWhere(lt(ERR, 0.01)), normalize: { worst: 0.3, best: 0.95 } },
    {
      id: 'stroke', label: 'Stroke achieved (min of max lift and full return)', unit: 'm', goal: 'maximize', weight: 1,
      expr: min(maxOver(Q), sub(LIFT, minOver(Q))), normalize: { worst: 0, best: LIFT },
    },
    {
      id: 'reach', label: 'Reach towards the follower foot (highest machine point, capped)', unit: 'm', goal: 'maximize', weight: 0.3,
      expr: min(maxOver(measure('maxY')), 0.62), normalize: { worst: 0.5, best: 0.62 },
    },
  ],
  success: and(lt(rms(ERR), 0.015), ge(fractionWhere(lt(ERR, 0.01)), 0.6)),
  penalties: [],
  disqualify: [{ id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-2.8, -1, 2.8, 3.8) }],
  difficultyLevels: [
    { id: 'precise', label: 'Precision cam (RMS < 1.2 cm, 80 % within ±1 cm)', patch: { success: and(lt(rms(ERR), 0.012), ge(fractionWhere(lt(ERR, 0.01)), 0.8)) } },
    { id: 'fast', label: 'High-speed (1 s cycle)', patch: { objectives: [
      { id: 'rms', label: 'RMS lift error', unit: 'm', goal: 'minimize', weight: 3, expr: rms(abs(sub(Q, profile(LIFT, 1)))), normalize: { worst: 0.13, best: 0.005 } },
    ], success: lt(rms(abs(sub(Q, profile(LIFT, 1)))), 0.012) } },
  ],
  reference: {
    baselineFitness: 0.111,
    targetFitness: 0.88,
    notes:
      "Lab (GA pop 32, seed 1, 20 gens): 0.111 -> 0.346 (a motor-driven crank lifting the follower once per turn). Default success relaxed to RMS < 1.5 cm and 60 % within +-1 cm (the old 1.2 cm / 80 % is kept as the 'precise' level): servo bandwidth limits how sharply a machine can turn the dwell corners. Hand-built reference (reference.test.ts): a rocker lever with a 12-step looping position sequence, solved at 0.88.",
  },
};
