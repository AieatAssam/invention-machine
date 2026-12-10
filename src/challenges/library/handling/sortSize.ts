import type { ChallengeSpec, Expr, ObjectSpec } from '../../../core';
import { ALL_CONTROLLERS, ALL_PARTS, machineOutside, pick } from './shared';

/** Ramp: y = RAMP_Y0 - (x - RAMP_X0) * SLOPE for x in [RAMP_X0, RAMP_X1]. */
const RAMP_X0 = -4, RAMP_X1 = -0.6, RAMP_Y0 = 2.8, SLOPE = 0.35;
const rampY = (x: number) => RAMP_Y0 - (x - RAMP_X0) * SLOPE;
const NX = SLOPE / Math.hypot(1, SLOPE), NY = 1 / Math.hypot(1, SLOPE);
/** Ball hanging `gap` above the ramp surface at x. */
const ball = (id: string, x: number, r: number, size: 'small' | 'large'): ObjectSpec => ({
  id, label: `${size === 'small' ? 'Small' : 'Large'} ball`, body: 'static', material: 'rubber', mass: size === 'small' ? 0.4 : 2,
  shapes: [{ type: 'circle', radius: r }],
  pose: { x: +(x + NX * (r + 0.45)).toFixed(3), y: +(rampY(x) + NY * (r + 0.45)).toFixed(3), angle: 0 }, tags: ['ball', size],
});

const at = (tag: string, region: string): Expr => ({ op: 'tagCount', tag, args: [{ op: 'inRegion', ref: '$item', region }] });
const correct: Expr = { op: 'add', args: [at('small', 'bin-small'), at('large', 'bin-large')] };
const wrong: Expr = { op: 'add', args: [at('small', 'bin-large'), at('large', 'bin-small')] };
/** Mean distance of each ball to ITS bin (shaping). */
const meanGap: Expr = {
  op: 'div',
  args: [{
    op: 'add', args: [
      { op: 'tagSum', tag: 'small', args: [{ op: 'distanceToRegion', ref: '$item', region: 'bin-small' }] },
      { op: 'tagSum', tag: 'large', args: [{ op: 'distanceToRegion', ref: '$item', region: 'bin-large' }] },
    ],
  }, 4],
};

/**
 * Size sorting. Four balls (two 0.16 m, two 0.34 m) are released one by one
 * at the top of a ramp, in an order and at times that change between
 * variations. Left alone they fly off the ramp end into the reject zone.
 * Each correctly binned ball scores +1 and each wrongly binned ball −1, so a
 * chute that dumps everything into one bin scores zero on the main term.
 */
export const sortSize: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-sort-size',
  title: 'Size Sorter',
  summary: 'Route small balls into the near bin and large balls into the far bin as they roll off a ramp.',
  description:
    'Four rubber balls are released one at a time at the top of a ramp: two small (0.16 m diameter, 0.4 kg) and two large ' +
    '(0.34 m, 2 kg). The release order and timing vary between evaluation conditions. Left alone, the balls fly off the ' +
    'ramp end and land in the reject zone. Build a sorter — a sieve, a gated chute, a flipper — anchored to the bin-wall ' +
    'mounts that sends small balls to the near bin and large balls to the far bin. Scored on the sorting score (+1 for ' +
    'each ball in its own bin, −1 for each ball in the other bin; weight 3), the number of balls delivered to any bin ' +
    '(weight 1) and the mean distance of each ball from its own bin (weight 1). Losing a ball out of the world ' +
    'disqualifies. Solved when all four balls end in their correct bins.',
  category: 'handling',
  tags: ['sorting', 'sieve', 'ramp', 'events', 'anchored'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A long ramp drops balls toward three open bins: a grey reject zone, a green bin for small balls and a blue bin for large ones.',
    camera: { center: { x: 0.8, y: 1.4 }, width: 11 },
    accent: '#4caf7a',
  },
  world: { bounds: { min: { x: -6, y: -2 }, max: { x: 8, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['ground', 'concrete', 'wood', 'rubber']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 14, height: 1 }, pose: { x: 1, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'ramp', shape: { type: 'polyline', points: [{ x: RAMP_X0, y: RAMP_Y0 + 0.6 }, { x: RAMP_X0, y: RAMP_Y0 }, { x: RAMP_X1, y: rampY(RAMP_X1) }] }, material: 'wood' },
    { id: 'ramp-support', shape: { type: 'box', width: 0.2, height: rampY(RAMP_X1) }, pose: { x: RAMP_X1 - 0.1, y: rampY(RAMP_X1) / 2 - 0.05, angle: 0 }, material: 'concrete' },
    { id: 'wall-a', shape: { type: 'box', width: 0.1, height: 0.45 }, pose: { x: 2.8, y: 0.225, angle: 0 }, material: 'concrete' },
    { id: 'wall-b', shape: { type: 'box', width: 0.1, height: 0.45 }, pose: { x: 4.1, y: 0.225, angle: 0 }, material: 'concrete' },
    { id: 'wall-c', shape: { type: 'box', width: 0.1, height: 0.45 }, pose: { x: 5.4, y: 0.225, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    ball('s1', -1.2, 0.08, 'small'),
    ball('l1', -1.9, 0.17, 'large'),
    ball('l2', -2.7, 0.17, 'large'),
    ball('s2', -3.4, 0.08, 'small'),
  ],
  joints: [],
  regions: [
    { id: 'reject', label: 'Reject zone', role: 'info', shape: { type: 'box', width: 3.2, height: 0.6 }, pose: { x: 1.15, y: 0.3, angle: 0 } },
    { id: 'bin-small', label: 'Small-ball bin', role: 'target', shape: { type: 'box', width: 1.2, height: 0.6 }, pose: { x: 3.45, y: 0.3, angle: 0 } },
    { id: 'bin-large', label: 'Large-ball bin', role: 'target', shape: { type: 'box', width: 1.2, height: 0.6 }, pose: { x: 4.75, y: 0.3, angle: 0 } },
  ],
  mounts: [
    { id: 'post', label: 'Ramp-end post', on: 'ground', position: { x: -0.45, y: 1.0 }, allowedJoints: ['revolute', 'weld'], capacity: 3 },
    { id: 'wall-a-top', label: 'Wall A top', on: 'ground', position: { x: 2.8, y: 0.5 }, allowedJoints: ['revolute', 'weld'], capacity: 3 },
    { id: 'wall-b-top', label: 'Wall B top', on: 'ground', position: { x: 4.1, y: 0.5 }, allowedJoints: ['revolute', 'weld'], capacity: 3 },
  ],
  build: {
    spawn: { x: 2, y: 1.2, angle: 0 },
    envelope: { min: { x: -0.5, y: 0.47 }, max: { x: 5.5, y: 2.2 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ['revolute', 'weld', 'spring', 'distance'],
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 16, maxJoints: 20, maxMass: 60, maxMotors: 2, maxMotorTorque: 80, maxMotorSpeed: 6, maxPower: 300 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 1 },
  events: [
    { at: 0.5, type: 'releaseObject', object: 's1' },
    { at: 2.5, type: 'releaseObject', object: 'l1' },
    { at: 4.5, type: 'releaseObject', object: 'l2' },
    { at: 6.5, type: 'releaseObject', object: 's2' },
  ],
  variations: {
    count: 5,
    params: [
      { path: 'events[0].at', distribution: { type: 'choice', values: [0.5, 2.5, 4.5, 6.5] } },
      { path: 'events[1].at', distribution: { type: 'choice', values: [1.5, 3.5, 5.5, 7.5] } },
      { path: 'events[2].at', distribution: { type: 'uniform', min: 0.5, max: 7.5 } },
      { path: 'events[3].at', distribution: { type: 'uniform', min: 0.5, max: 7.5 } },
      { path: 'materials.rubber.restitution', distribution: { type: 'uniform', min: 0.15, max: 0.45 } },
    ],
  },
  metrics: {
    correct: { label: 'Balls in the correct bin', expr: correct },
    wrong: { label: 'Balls in the wrong bin', expr: wrong },
    rejected: { label: 'Balls in the reject zone', expr: at('ball', 'reject') },
    meanGap: { label: 'Mean distance to own bin', unit: 'm', expr: meanGap },
  },
  objectives: [
    { id: 'sorted', label: 'Sorting score (correct − wrong)', goal: 'maximize', weight: 3, expr: { op: 'sub', args: [correct, wrong] }, normalize: { worst: 0, best: 4 } },
    { id: 'delivered', label: 'Balls delivered to a bin', goal: 'maximize', weight: 1, expr: { op: 'add', args: [correct, wrong] }, normalize: { worst: 0, best: 4 } },
    { id: 'gap', label: 'Mean distance to own bin', unit: 'm', goal: 'minimize', weight: 1, expr: meanGap, normalize: { worst: 2.6, best: 0 } },
  ],
  success: { op: 'ge', args: [correct, 4] },
  penalties: [],
  disqualify: [
    {
      id: 'ball-lost', label: 'A ball left the world',
      when: { op: 'tagAny', tag: 'ball', args: [{ op: 'or', args: [{ op: 'lt', args: [{ op: 'posY', ref: '$item' }, -1] }, { op: 'gt', args: [{ op: 'posX', ref: '$item' }, 7.5] }] }] },
    },
    { id: 'machine-lost', label: 'Machine left the world', when: machineOutside(-5.5, 7.5, -1, 5.5) },
  ],
  difficultyLevels: [
    { id: 'passive', label: 'Passive sorter (no motors)', patch: { build: { allowMotors: false, limits: { maxMotors: 0 } } } },
  ],
  reference: {
    baselineFitness: 0.090,
    targetFitness: 0.106,
    notes: 'GA 20 gen × 32: deflectors on the ramp-end post change where balls land but none are binned yet. Intended mechanism: a chute from the ramp end with a 0.2 m slot over the near bin (a sieve) so small balls drop through and large ones roll on.',
  },
};
