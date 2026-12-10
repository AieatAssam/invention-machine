import type { ChallengeSpec, Expr, ObjectSpec } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, add, and, clamp, div, eq, fractionWhere, ge, inRegion, machineOutside, maxOver, mod, abs, outside, rms,
  sub, tagAny, tagCount, time,
} from './kit';

const N = 6;
const RELEASE = [0, 0.3, 0.6, 4.0, 4.3, 8.0];
const T = 1.5; // target spacing, s
const DURATION = 16;
const balls: ObjectSpec[] = Array.from({ length: N }, (_, i) => ({
  id: `ball${i + 1}`, label: `Ball ${i + 1}`, body: 'static', material: 'ball', mass: 0.5,
  shapes: [{ type: 'circle', radius: 0.08 }], pose: { x: -0.75 + 0.004 * i, y: 1.75 + i * 0.2, angle: 0 }, tags: ['ball'], color: '#e0803a',
}));

const T0 = 4.0; // first takt instant
/** Balls delivered so far (in the pit). */
const DELIVERED: Expr = tagCount('ball', inRegion('$item', 'pit'));
/** Takt schedule: one ball due at T0, T0+T, … (floor via x − mod(x, 1)), clamped to 0..N. */
function dueFor(takt: number): Expr {
  const x = div(sub(time, T0), takt);
  return clamp(add(sub(x, mod(x, 1)), 1), 0, N);
}
const lagFor = (takt: number): Expr => sub(DELIVERED, dueFor(takt));
const DUE = dueFor(T);
const LAG = lagFor(T);
const ON_TAKT: Expr = eq(DELIVERED, DUE, 0.1);

/**
 * Metering escapement / takt feeder. Balls arrive in irregular bunches; the
 * downstream station takes exactly one ball every 1.5 s, starting at 4 s.
 * The delivered count N(t) is compared with the takt schedule at every step
 * (identity-free, so balls overtaking each other do not matter). Holding the
 * queue and releasing one ball per beat — an oscillating gate, a star wheel or
 * a ball-triggered escapement — solves it; trapping balls leaves N(t) behind
 * schedule and scores badly.
 */
export const spacing: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-spacing',
  title: 'Takt Feeder',
  summary: 'Balls arrive in irregular bunches; deliver them to the station on a strict takt — one ball every 1.5 s from t = 4 s.',
  description:
    'Six 0.5 kg balls are dropped onto a gently sloping track in bunches (at 0, 0.3, 0.6, 4.0, 4.3 and 8.0 s) and roll down into the ' +
    'station pit. The station works on a takt: the k-th ball is due at 4 + 1.5·(k−1) s (4, 5.5, 7, 8.5, 10, 11.5 s) — never earlier, never ' +
    'later. Build a metering device (a gate that holds the queue and lets one ball through per beat, a star wheel, a ball-triggered ' +
    'escapement…). At every step the number of balls delivered so far is compared with the number due by then. Scoring: the RMS of ' +
    'that difference over the run (main), the fraction of time the delivered count matches the schedule exactly, and the largest lead or ' +
    'lag seen. Solved when all six balls are delivered and the count matches the schedule at least 90 % of the time. Losing a ball or ' +
    'the machine out of the cell disqualifies.',
  category: 'automation',
  tags: ['spacing', 'metering', 'escapement', 'timing', 'flow-control'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'A long, gently sloping wooden track carries orange balls down to a pit on the right; the machine sits above the track.',
    camera: { center: { x: 2, y: 1.4 }, width: 7.5 },
    accent: '#e0803a',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 8, y: 7 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, wood: MAT.wood, ball: { friction: 0.8, restitution: 0.05, density: 900, color: '#e0803a' } },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 12, height: 1 }, pose: { x: 2, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'track', shape: { type: 'box', width: 5, height: 0.1 }, pose: { x: 1.5, y: 1.2, angle: -0.12 }, material: 'wood', label: 'Track' },
    { id: 'track-back', shape: { type: 'box', width: 0.1, height: 2.6 }, pose: { x: -1.0, y: 2.75, angle: 0 }, material: 'wood' },
    { id: 'hopper-front', shape: { type: 'box', width: 0.06, height: 1.3 }, pose: { x: -0.52, y: 2.6, angle: 0 }, material: 'wood' },
    { id: 'pit-left', shape: { type: 'box', width: 0.1, height: 0.7 }, pose: { x: 3.95, y: 0.35, angle: 0 }, material: 'wood' },
    { id: 'pit-wall', shape: { type: 'box', width: 0.1, height: 1.2 }, pose: { x: 5.3, y: 0.6, angle: 0 }, material: 'wood' },
  ],
  objects: balls,
  joints: [],
  regions: [
    { id: 'exit', label: 'Exit zone', role: 'checkpoint', shape: { type: 'box', width: 1.2, height: 0.6 }, pose: { x: 4.6, y: 0.5, angle: 0 } },
    { id: 'pit', label: 'Pit', role: 'target', shape: { type: 'box', width: 1.3, height: 1.2 }, pose: { x: 4.6, y: 0.6, angle: 0 } },
  ],
  mounts: [
    { id: 'gate-upper', label: 'Upper gate pivot', on: 'ground', position: { x: 0.9, y: 1.62 }, capacity: 2 },
    { id: 'gate-lower', label: 'Lower gate pivot', on: 'ground', position: { x: 2.4, y: 1.5 }, capacity: 2 },
    { id: 'frame', label: 'Overhead frame', on: 'ground', position: { x: 1.6, y: 2.4 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 1.7, y: 2.0, angle: 0 },
    envelope: { min: { x: 0.2, y: 1.48 }, max: { x: 3.4, y: 2.8 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 20, maxMotors: 2, maxMotorTorque: 40, maxMotorSpeed: 8, maxPower: 200, maxSprings: 4 },
  },
  simulation: { duration: DURATION, timestep: 1 / 120, settleTime: 0.5 },
  events: balls.map((b, i) => ({ at: RELEASE[i], type: 'releaseObject' as const, object: b.id })),
  variations: {
    count: 4,
    params: [
      { path: 'events[1].at', distribution: { type: 'uniform', min: -0.2, max: 0.3 }, relative: true },
      { path: 'events[3].at', distribution: { type: 'uniform', min: -0.8, max: 0.8 }, relative: true },
      { path: 'events[5].at', distribution: { type: 'uniform', min: -1.0, max: 1.0 }, relative: true },
      { path: 'materials.ball.friction', distribution: { type: 'uniform', min: 0.5, max: 1.0 } },
    ],
  },
  metrics: {
    delivered: { label: 'Balls delivered (end)', expr: DELIVERED },
    rmsLag: { label: 'RMS deviation from the takt schedule', unit: 'balls', expr: rms(LAG) },
    onTakt: { label: 'Fraction of time on schedule', expr: fractionWhere(ON_TAKT) },
    worstLag: { label: 'Largest lead or lag', unit: 'balls', expr: maxOver(abs(LAG)) },
  },
  objectives: [
    { id: 'takt', label: 'RMS deviation from the takt schedule', unit: 'balls', goal: 'minimize', weight: 3, expr: rms(LAG), normalize: { worst: 0.85, best: 0.05 } },
    { id: 'on-takt', label: 'Fraction of time on schedule', goal: 'maximize', weight: 1, expr: fractionWhere(ON_TAKT), normalize: { worst: 0.62, best: 0.97 } },
    { id: 'excursion', label: 'Largest lead or lag', unit: 'balls', goal: 'minimize', weight: 1, expr: maxOver(abs(LAG)), normalize: { worst: 2, best: 1 } },
  ],
  success: and(ge(DELIVERED, N), ge(fractionWhere(ON_TAKT), 0.9)),
  penalties: [],
  disqualify: [
    { id: 'ball-lost', label: 'A ball left the cell', when: tagAny('ball', outside('$item', -3.5, -1, 7.5, 6.5)) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.5, -1, 7.5, 6.5) },
  ],
  difficultyLevels: [
    { id: 'fast-takt', label: 'Fast takt (1.0 s)', patch: { objectives: [
      { id: 'takt', label: 'RMS deviation from the 1.0 s takt', unit: 'balls', goal: 'minimize', weight: 3, expr: rms(lagFor(1.0)), normalize: { worst: 1.0, best: 0.05 } },
      { id: 'on-takt', label: 'Fraction of time on schedule', goal: 'maximize', weight: 1, expr: fractionWhere(eq(DELIVERED, dueFor(1.0), 0.1)), normalize: { worst: 0.5, best: 0.97 } },
    ], success: and(ge(DELIVERED, N), ge(fractionWhere(eq(DELIVERED, dueFor(1.0), 0.1)), 0.9)) } },
  ],
  reference: {
    baselineFitness: 0.182,
    targetFitness: 0.479,
    notes:
      'Lab (nominal, 10 gens x 24): an empty hopper scores some schedule credit early on; champions are oscillating gates whose period evolves towards the 1.5 s takt so balls leave one at a time.',
  },
};
