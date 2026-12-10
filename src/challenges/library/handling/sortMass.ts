import type { ChallengeSpec, Expr, ObjectSpec } from '../../../core';
import { ALL_PARTS, machineOutside, pick } from './shared';

/** Chute: straight incline from (X0, Y0) down to (0, Y1). */
const X0 = -2.6, Y0 = 3.1, Y1 = 1.5;
const SLOPE = (Y0 - Y1) / -X0;
const chuteY = (x: number) => Y1 + (0 - x) * SLOPE;
const NX = SLOPE / Math.hypot(1, SLOPE), NY = 1 / Math.hypot(1, SLOPE);
const ANG = -Math.atan(SLOPE);
const box = (id: string, x: number, heavy: boolean, light = 0.5): ObjectSpec => ({
  id, label: heavy ? 'Heavy parcel (4 kg)' : `Light parcel (${light} kg)`, body: 'static', material: 'cargo', mass: heavy ? 4 : light,
  shapes: [{ type: 'box', width: 0.22, height: 0.22 }],
  pose: { x: +(x + NX * 0.45).toFixed(3), y: +(chuteY(x) + NY * 0.45).toFixed(3), angle: +ANG.toFixed(4) },
  tags: ['parcel', heavy ? 'heavy' : 'light'], color: heavy ? '#7a4a2a' : '#e8c98a',
});

const parcels = (light: number): ObjectSpec[] => [box('p1', -0.6, false, light), box('p2', -1.15, true), box('p3', -1.7, true), box('p4', -2.25, false, light)];

const at = (tag: string, region: string): Expr => ({ op: 'tagCount', tag, args: [{ op: 'inRegion', ref: '$item', region }] });
const correct: Expr = { op: 'add', args: [at('heavy', 'bin-heavy'), at('light', 'bin-light')] };
const wrong: Expr = { op: 'add', args: [at('heavy', 'bin-light'), at('light', 'bin-heavy')] };
const meanGap: Expr = {
  op: 'div',
  args: [{
    op: 'add', args: [
      { op: 'tagSum', tag: 'heavy', args: [{ op: 'distanceToRegion', ref: '$item', region: 'bin-heavy' }] },
      { op: 'tagSum', tag: 'light', args: [{ op: 'distanceToRegion', ref: '$item', region: 'bin-light' }] },
    ],
  }, 4],
};

/**
 * Mass sorting with a PASSIVE mechanism (no motors, no sensors): identical-
 * looking 0.22 m parcels, light (0.5 kg) and heavy (4 kg), slide down a chute
 * in a varying order. Heavy ones must drop into the bin right under the chute
 * end, light ones must be carried on to the far bin — the classic answer is a
 * spring- or counterweight-balanced trapdoor that only a heavy parcel tips.
 * Friction is mass-independent, so all parcels arrive at the same speed.
 */
export const sortMass: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-sort-mass',
  title: 'Weigh-Gate Sorter',
  summary: 'Build a passive balance gate that drops heavy parcels into the near bin and lets light ones carry on to the far bin.',
  description:
    'Four identical-looking 0.22 m parcels slide down a chute one at a time — two light (0.5 kg) and two heavy (4 kg) — ' +
    'in an order and at times that vary between evaluation conditions. Left alone they fly off the chute end into the ' +
    'reject zone. Build a purely passive sorter (no motors, no sensors; springs, counterweights, pivots and links are ' +
    'allowed) anchored to the mounts, that drops heavy parcels into the bin directly below the chute end and sends light ' +
    'parcels on to the far bin. Scored on the sorting score (+1 per parcel in its own bin, −1 per parcel in the other ' +
    'bin; weight 3), parcels delivered to any bin (weight 1) and the mean distance of each parcel from its own bin ' +
    '(weight 0.5). Solved when all four parcels end in their correct bins.',
  category: 'handling',
  tags: ['sorting', 'passive', 'balance', 'springs', 'events'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A steep wooden chute ends above a deep brown bin; beyond a grey reject zone stands a pale bin for light parcels.',
    camera: { center: { x: 0.6, y: 1.3 }, width: 8 },
    accent: '#7a4a2a',
  },
  world: { bounds: { min: { x: -5, y: -2 }, max: { x: 6, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ...pick(['ground', 'concrete', 'cargo']),
    chute: { friction: 0.2, restitution: 0.05, density: 600, color: '#b0814f' },
  },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 11, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'chute', shape: { type: 'polyline', points: [{ x: X0, y: Y0 + 0.6 }, { x: X0, y: Y0 }, { x: 0, y: Y1 }] }, material: 'chute' },
    { id: 'chute-leg', shape: { type: 'box', width: 0.15, height: 1.2 }, pose: { x: -0.7, y: 0.6, angle: 0 }, material: 'concrete' },
    { id: 'wall-h0', shape: { type: 'box', width: 0.1, height: 0.4 }, pose: { x: -0.45, y: 0.2, angle: 0 }, material: 'concrete' },
    { id: 'wall-h1', shape: { type: 'box', width: 0.1, height: 0.4 }, pose: { x: 0.6, y: 0.2, angle: 0 }, material: 'concrete' },
    { id: 'wall-l0', shape: { type: 'box', width: 0.1, height: 0.4 }, pose: { x: 2.4, y: 0.2, angle: 0 }, material: 'concrete' },
    { id: 'wall-l1', shape: { type: 'box', width: 0.1, height: 0.4 }, pose: { x: 3.5, y: 0.2, angle: 0 }, material: 'concrete' },
  ],
  objects: parcels(0.5),
  joints: [],
  regions: [
    { id: 'bin-heavy', label: 'Heavy bin', role: 'target', shape: { type: 'box', width: 1.0, height: 0.55 }, pose: { x: 0.075, y: 0.275, angle: 0 } },
    { id: 'reject', label: 'Reject zone', role: 'info', shape: { type: 'box', width: 1.7, height: 0.55 }, pose: { x: 1.5, y: 0.275, angle: 0 } },
    { id: 'bin-light', label: 'Light bin', role: 'target', shape: { type: 'box', width: 1.0, height: 0.55 }, pose: { x: 2.95, y: 0.275, angle: 0 } },
  ],
  mounts: [
    { id: 'chute-end', label: 'Chute-end pivot', on: 'ground', position: { x: 0.08, y: 1.4 }, allowedJoints: ['revolute', 'weld', 'spring', 'distance'], capacity: 3 },
    { id: 'wall-h1-top', label: 'Heavy-bin wall', on: 'ground', position: { x: 0.6, y: 0.45 }, allowedJoints: ['revolute', 'weld', 'spring', 'distance'], capacity: 3 },
    { id: 'wall-l0-top', label: 'Light-bin wall', on: 'ground', position: { x: 2.4, y: 0.45 }, allowedJoints: ['revolute', 'weld', 'spring', 'distance'], capacity: 3 },
  ],
  build: {
    spawn: { x: 1.4, y: 1.0, angle: 0 },
    envelope: { min: { x: 0.03, y: 0.42 }, max: { x: 3.6, y: 1.9 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ['revolute', 'weld', 'spring', 'distance'],
    allowedControllers: [],
    allowMotors: false,
    allowSensors: false,
    allowGears: false,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 50, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 4, maxSpringStiffness: 3000 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 1 },
  events: [
    { at: 0.5, type: 'releaseObject', object: 'p1' },
    { at: 3, type: 'releaseObject', object: 'p2' },
    { at: 5.5, type: 'releaseObject', object: 'p3' },
    { at: 8, type: 'releaseObject', object: 'p4' },
  ],
  variations: {
    count: 5,
    params: [
      { path: 'events[0].at', distribution: { type: 'choice', values: [0.5, 3, 5.5, 8] } },
      { path: 'events[1].at', distribution: { type: 'choice', values: [1.5, 4, 6.5, 9] } },
      { path: 'events[2].at', distribution: { type: 'uniform', min: 0.5, max: 9 } },
      { path: 'events[3].at', distribution: { type: 'uniform', min: 0.5, max: 9 } },
      { path: 'materials.chute.friction', distribution: { type: 'uniform', min: 0.12, max: 0.3 } },
    ],
  },
  metrics: {
    correct: { label: 'Parcels in the correct bin', expr: correct },
    wrong: { label: 'Parcels in the wrong bin', expr: wrong },
    rejected: { label: 'Parcels in the reject zone', expr: at('parcel', 'reject') },
    meanGap: { label: 'Mean distance to own bin', unit: 'm', expr: meanGap },
  },
  objectives: [
    { id: 'sorted', label: 'Sorting score (correct − wrong)', goal: 'maximize', weight: 3, expr: { op: 'sub', args: [correct, wrong] }, normalize: { worst: 0, best: 4 } },
    { id: 'delivered', label: 'Parcels delivered to a bin', goal: 'maximize', weight: 1, expr: { op: 'add', args: [correct, wrong] }, normalize: { worst: 0, best: 4 } },
    { id: 'gap', label: 'Mean distance to own bin', unit: 'm', goal: 'minimize', weight: 0.5, expr: meanGap, normalize: { worst: 1.6, best: 0 } },
  ],
  success: { op: 'ge', args: [correct, 4] },
  penalties: [],
  disqualify: [
    {
      id: 'parcel-lost', label: 'A parcel left the world',
      when: { op: 'tagAny', tag: 'parcel', args: [{ op: 'or', args: [{ op: 'lt', args: [{ op: 'posY', ref: '$item' }, -1] }, { op: 'gt', args: [{ op: 'posX', ref: '$item' }, 5.5] }] }] },
    },
    { id: 'machine-lost', label: 'Machine left the world', when: machineOutside(-4.5, 5.5, -1, 5.5) },
  ],
  difficultyLevels: [
    { id: 'close-weights', label: 'Closer masses (light parcels 1.5 kg)', patch: { objects: parcels(1.5) } },
  ],
  reference: {
    baselineFitness: 0.257,
    targetFitness: 0.520,
    notes: 'GA 30 gen × 40: a passive pivoting gate on the chute-end pivot with a counterweight drops heavy parcels into the near bin (2 correct, 0 wrong); light parcels are not yet carried on to the far bin.',
  },
};
